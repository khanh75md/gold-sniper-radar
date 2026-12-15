const express = require('express');
const cors = require('cors');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;
const API_SECRET_KEY = process.env.API_SECRET_KEY || 'XM_GOLD_SNIPER_2026';
const DISCORD_WEBHOOK_URL = process.env.DISCORD_WEBHOOK_URL || https://discord.com/api/webhooks/1582298001500799048/kJdle3Y4D4IMpCBOsjr0uCooynkqSBJyVj7mVF3Z-wsNjZT-ge5q-mLCQXDlIvMEuoyZ;

app.use(cors());
app.use(express.json({ limit: '5mb' }));
app.use(express.static(path.join(__dirname, 'public')));

const defaultState = {
    status: 'WAITING_DATA',
    message: 'Đang chờ dữ liệu từ MT5 XM...',
    lastUpdate: null,
    symbol: 'GOLD.i#',
    digits: 2,
    bid: 0,
    ask: 0,
    spreadPoints: 0,
    radarAstro: { trend: 'NEUTRAL', note: 'Đang chờ kết nối MT5 XM...', h4Trend: 'NEUTRAL', h1Trend: 'NEUTRAL', adx: 0, rsi: 0 },
    aiSniper: { signal: 'WAIT', reason: 'Chưa có dữ liệu nến từ MT5', entry: 0, sl: 0, tp1: 0, tp2: 0, atr: 0 },
    score: 0
};

function calculateEMA(closes, period) {
    if (!closes || closes.length < period) return [];
    const k = 2 / (period + 1);
    let ema = [closes[0]];
    for (let i = 1; i < closes.length; i++) {
        ema.push(closes[i] * k + ema[i - 1] * (1 - k));
    }
    return ema;
}

function calculateRSI(closes, period = 14) {
    if (!closes || closes.length <= period) return 50;
    let gains = 0, losses = 0;
    for (let i = 1; i <= period; i++) {
        const diff = closes[i] - closes[i - 1];
        if (diff >= 0) gains += diff;
        else losses -= diff;
    }
    let avgGain = gains / period;
    let avgLoss = losses / period;
    for (let i = period + 1; i < closes.length; i++) {
        const diff = closes[i] - closes[i - 1];
        const gain = diff >= 0 ? diff : 0;
        const loss = diff < 0 ? -diff : 0;
        avgGain = (avgGain * (period - 1) + gain) / period;
        avgLoss = (avgLoss * (period - 1) + loss) / period;
    }
    if (avgLoss === 0) return 100;
    const rs = avgGain / avgLoss;
    return 100 - (100 / (1 + rs));
}

function calculateATR(candles, period = 14) {
    if (!candles || candles.length <= period) return 0;
    let trs = [];
    for (let i = 1; i < candles.length; i++) {
        const h = candles[i].high;
        const l = candles[i].low;
        const pc = candles[i - 1].close;
        const tr = Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc));
        trs.push(tr);
    }
    let atr = trs.slice(0, period).reduce((a, b) => a + b, 0) / period;
    for (let i = period; i < trs.length; i++) {
        atr = (atr * (period - 1) + trs[i]) / period;
    }
    return atr;
}

function calculateADX(candles, period = 14) {
    if (!candles || candles.length <= period * 2) return 20;
    let plusDM = [], minusDM = [], tr = [];
    for (let i = 1; i < candles.length; i++) {
        const upMove = candles[i].high - candles[i - 1].high;
        const downMove = candles[i - 1].low - candles[i].low;
        plusDM.push(upMove > downMove && upMove > 0 ? upMove : 0);
        minusDM.push(downMove > upMove && downMove > 0 ? downMove : 0);
        tr.push(Math.max(
            candles[i].high - candles[i].low,
            Math.abs(candles[i].high - candles[i - 1].close),
            Math.abs(candles[i].low - candles[i - 1].close)
        ));
    }
    const smooth = (arr) => {
        let res = [arr.slice(0, period).reduce((a, b) => a + b, 0)];
        for (let i = period; i < arr.length; i++) {
            res.push(res[res.length - 1] - (res[res.length - 1] / period) + arr[i]);
        }
        return res;
    };
    const sTR = smooth(tr);
    const sPlusDM = smooth(plusDM);
    const sMinusDM = smooth(minusDM);
    let dx = [];
    for (let i = 0; i < sTR.length; i++) {
        const pDI = (sPlusDM[i] / sTR[i]) * 100;
        const mDI = (sMinusDM[i] / sTR[i]) * 100;
        const sum = pDI + mDI;
        dx.push(sum === 0 ? 0 : (Math.abs(pDI - mDI) / sum) * 100);
    }
    if (dx.length < period) return 20;
    let adx = dx.slice(0, period).reduce((a, b) => a + b, 0) / period;
    for (let i = period; i < dx.length; i++) {
        adx = (adx * (period - 1) + dx[i]) / period;
    }
    return adx;
}
function analyzeMarket(data) {
    const { symbol, bid, ask, digits, h4, h1, m15, m5 } = data;
    const point = Math.pow(10, -digits);
    const spreadPoints = Math.round((ask - bid) / point);

    const now = new Date();
    const vnTimeStr = now.toLocaleTimeString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' });
    const vnHour = Number(now.toLocaleTimeString('en-GB', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit' }));
    const isRollover = (vnHour >= 4 && vnHour < 7);

    // --- TẦNG 1: RADARASTRO (HẠ NGƯỠNG ADX XUỐNG 18) ---
    const h4Closes = h4.map(c => c.close);
    const h4Ema20 = calculateEMA(h4Closes, 20).pop();
    const h4Ema50 = calculateEMA(h4Closes, 50).pop();
    const h4Last = h4Closes[h4Closes.length - 1];
    let h4Trend = 'SIDEWAY';
    if (h4Last > h4Ema20 && h4Ema20 > h4Ema50) h4Trend = 'BULLISH';
    else if (h4Last < h4Ema20 && h4Ema20 < h4Ema50) h4Trend = 'BEARISH';

    const h1Closes = h1.map(c => c.close);
    const h1Ema20 = calculateEMA(h1Closes, 20).pop();
    const h1Ema50 = calculateEMA(h1Closes, 50).pop();
    const h1Last = h1Closes[h1Closes.length - 1];
    const h1Adx = calculateADX(h1, 14);
    const h1Rsi = calculateRSI(h1Closes, 14);

    let h1Trend = 'SIDEWAY';
    if (h1Last > h1Ema20 && h1Ema20 > h1Ema50) h1Trend = 'BULLISH';
    else if (h1Last < h1Ema20 && h1Ema20 < h1Ema50) h1Trend = 'BEARISH';

    let radarTrend = 'NO_TRADE';
    let radarNote = 'Thị trường đi ngang hoặc H4/H1 chưa đồng pha.';

    if (h1Adx < 18) {
        radarTrend = 'SIDEWAY';
        radarNote = 'ADX H1 thấp (' + h1Adx.toFixed(1) + ' < 18) - Sóng yếu, dễ quét 2 đầu.';
    } else if (h4Trend === 'BULLISH' && h1Trend === 'BULLISH') {
        radarTrend = 'BUY_ONLY';
        radarNote = 'H4 & H1 đồng thuận Tăng (ADX >= 18). Bật đèn xanh canh BUY.';
    } else if (h4Trend === 'BEARISH' && h1Trend === 'BEARISH') {
        radarTrend = 'SELL_ONLY';
        radarNote = 'H4 & H1 đồng thuận Giảm (ADX >= 18). Bật đèn xanh canh SELL.';
    } else if (h1Trend === 'BULLISH' && h1Adx >= 21) {
        radarTrend = 'BUY_ONLY';
        radarNote = 'Sóng H1 Tăng rõ (ADX >= 21). Ưu tiên canh BUY theo H1.';
    } else if (h1Trend === 'BEARISH' && h1Adx >= 21) {
        radarTrend = 'SELL_ONLY';
        radarNote = 'Sóng H1 Giảm rõ (ADX >= 21). Ưu tiên canh SELL theo H1.';
    }

    // --- TẦNG 2: AI SNIPER V4.0 (KẾT HỢP M15 + M5 BÓP CÒ SỚM) ---
    const m15Closes = m15.map(c => c.close);
    const m15Ema20 = calculateEMA(m15Closes, 20).pop();
    const m15Ema50 = calculateEMA(m15Closes, 50).pop();
    const m15Atr = calculateATR(m15, 14);
    const m15Rsi = calculateRSI(m15Closes, 14);
    const m15Last = m15Closes[m15Closes.length - 1];

    // Phân tích khung M5 để bóp cò chính xác
    const hasM5 = Array.isArray(m5) && m5.length > 50;
    const m5Closes = hasM5 ? m5.map(c => c.close) : m15Closes;
    const m5Ema20 = calculateEMA(m5Closes, 20).pop();
    const m5Ema50 = calculateEMA(m5Closes, 50).pop();
    const m5Atr = hasM5 ? calculateATR(m5, 14) : m15Atr * 0.6;
    const c5Prev = hasM5 ? m5[m5.length - 3] : m15[m15.length - 3];
    const c5Closed = hasM5 ? m5[m5.length - 2] : m15[m15.length - 2];

    let m5Status = 'NEUTRAL';
    if (c5Closed.close > m5Ema20 && m5Ema20 > m5Ema50) m5Status = 'BULLISH';
    else if (c5Closed.close < m5Ema20 && m5Ema20 < m5Ema50) m5Status = 'BEARISH';

    let sniperSignal = 'WAIT';
    let sniperReason = 'Đang quét điểm đồng pha M15 & M5...';
    let entry = 0, sl = 0, tp1 = 0, tp2 = 0;
    let score = 0;

    if (h4Trend === h1Trend && h4Trend !== 'SIDEWAY') score += 35;
    if (h1Adx >= 18) score += 20;
    if (!isRollover && spreadPoints <= 35) score += 15;

    if (isRollover || spreadPoints > 45) {
        sniperSignal = 'BLOCKED';
        sniperReason = 'Cảnh báo Spread cao (' + spreadPoints + ' pts) hoặc giờ giao phiên. Tạm ngưng bóp cò.';
    } else if (radarTrend === 'BUY_ONLY') {
        if (m5Status === 'BULLISH') score += 10;
        if (h1Rsi > 76) {
            sniperSignal = 'WAIT';
            sniperReason = 'RSI H1 quá mua (' + h1Rsi.toFixed(1) + '). Chờ nhịp hạ nhiệt.';
        } else {
            // M15 giữ cấu trúc tăng + M5 hồi chạm EMA20/50 và đóng nến xanh vượt đỉnh nến trước
            const m15Aligned = m15Last > m15Ema50;
            const m5Pullback = c5Closed.low <= m5Ema20 * 1.0005 && c5Closed.close > m5Ema50;
            const m5Trigger = c5Closed.close > c5Closed.open && c5Closed.close > c5Prev.high;

            if (m15Aligned && m5Pullback && m5Trigger) {
                sniperSignal = 'BUY';
                sniperReason = 'M15 giữ sóng Tăng + Nến M5 hồi chạm hỗ trợ động và bật tăng xác nhận!';
                entry = ask;
                const slDist = Math.max(m5Atr * 2.0, (ask - c5Closed.low) + m5Atr * 0.4);
                sl = Number((entry - slDist).toFixed(digits));
                tp1 = Number((entry + slDist * 1.5).toFixed(digits));
                tp2 = Number((entry + slDist * 2.5).toFixed(digits));
                score = Math.min(100, score + 20);
            } else {
                sniperReason = 'Đèn xanh BUY: Chờ nến M5 hồi về vùng ' + m5Ema50.toFixed(digits) + ' - ' + m5Ema20.toFixed(digits) + ' và đóng xanh vượt đỉnh trước.';
            }
        }
    } else if (radarTrend === 'SELL_ONLY') {
        if (m5Status === 'BEARISH') score += 10;
        if (h1Rsi < 24) {
            sniperSignal = 'WAIT';
            sniperReason = 'RSI H1 quá bán (' + h1Rsi.toFixed(1) + '). Chờ nhịp hồi kỹ thuật.';
        } else {
            const m15Aligned = m15Last < m15Ema50;
            const m5Pullback = c5Closed.high >= m5Ema20 * 0.9995 && c5Closed.close < m5Ema50;
            const m5Trigger = c5Closed.close < c5Closed.open && c5Closed.close < c5Prev.low;

            if (m15Aligned && m5Pullback && m5Trigger) {
                sniperSignal = 'SELL';
                sniperReason = 'M15 giữ sóng Giảm + Nến M5 hồi chạm kháng cự động và đảo chiều giảm!';
                entry = bid;
                const slDist = Math.max(m5Atr * 2.0, (c5Closed.high - bid) + m5Atr * 0.4);
                sl = Number((entry + slDist).toFixed(digits));
                tp1 = Number((entry - slDist * 1.5).toFixed(digits));
                tp2 = Number((entry - slDist * 2.5).toFixed(digits));
                score = Math.min(100, score + 20);
            } else {
                sniperReason = 'Đèn xanh SELL: Chờ nến M5 hồi lên vùng ' + m5Ema20.toFixed(digits) + ' - ' + m5Ema50.toFixed(digits) + ' và đóng đỏ phá đáy trước.';
            }
        }
    } else {
        sniperSignal = 'LOCKED';
        sniperReason = 'RadarAstro đang khóa do ADX < 18 hoặc chưa rõ xu hướng lớn.';
    }

    return {
        status: 'ACTIVE',
        lastUpdate: vnTimeStr,
        symbol,
        digits,
        bid,
        ask,
        spreadPoints,
        isRollover,
        radarAstro: {
            trend: radarTrend,
            note: radarNote,
            h4Trend,
            h1Trend,
            adx: Number(h1Adx.toFixed(1)),
            rsi: Number(h1Rsi.toFixed(1))
        },
        aiSniper: {
            signal: sniperSignal,
            reason: sniperReason,
            m5Status,
            entry,
            sl,
            tp1,
            tp2,
            atr: Number(m5Atr.toFixed(digits)),
            m15Rsi: Number(m15Rsi.toFixed(1))
        },
        score
    };
}

app.post('/api/mt5-data', async (req, res) => {
    try {
        const clientKey = req.headers['x-api-key'];
        if (clientKey !== API_SECRET_KEY) {
            return res.status(401).json({ error: 'Sai API Key bảo mật!' });
        }
        if (!req.body || !req.body.m15 || !req.body.h1 || !req.body.h4) {
            return res.status(400).json({ error: 'Thiếu dữ liệu nến từ MT5' });
        }
        const analyzed = analyzeMarket(req.body);
        const redisUrl = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
        const redisToken = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
        
        if (redisUrl && redisToken) {
            let prevSignal = 'LOCKED';
            let prevEntry = 0;
            try {
                const prevRes = await fetch(redisUrl, {
                    method: 'POST',
                    headers: { Authorization: 'Bearer ' + redisToken, 'Content-Type': 'application/json' },
                    body: JSON.stringify(['GET', 'gold_radar_state'])
                });
                const prevJson = await prevRes.json();
                if (prevJson && prevJson.result) {
                    const oldData = JSON.parse(prevJson.result);
                    prevSignal = oldData.aiSniper ? oldData.aiSniper.signal : 'LOCKED';
                    prevEntry = oldData.aiSniper ? oldData.aiSniper.entry : 0;
                }
            } catch (e) {}

            await fetch(redisUrl, {
                method: 'POST',
                headers: { Authorization: 'Bearer ' + redisToken, 'Content-Type': 'application/json' },
                body: JSON.stringify(['SET', 'gold_radar_state', JSON.stringify(analyzed)])
            });

            const sig = analyzed.aiSniper.signal;
            const isNewSignal = (sig === 'BUY' || sig === 'SELL') && (sig !== prevSignal || Math.abs(analyzed.aiSniper.entry - prevEntry) > 0.5);

            if (isNewSignal && DISCORD_WEBHOOK_URL && DISCORD_WEBHOOK_URL.includes('/api/webhooks/')) {
                const isBuy = sig === 'BUY';
                const discordPayload = {
                    username: 'RadarAstro x AI Sniper V4.0',
                    embeds: [{
                        title: (isBuy ? '🚀 TÍN HIỆU BUY VÀNG (' : '🔻 TÍN HIỆU SELL VÀNG (') + analyzed.symbol + ')',
                        description: analyzed.aiSniper.reason,
                        color: isBuy ? 1096065 : 15679556,
                        fields: [
                            { name: '📍 ENTRY', value: '**' + analyzed.aiSniper.entry + '**', inline: true },
                            { name: '🛑 STOP LOSS', value: '**' + analyzed.aiSniper.sl + '**', inline: true },
                            { name: '📊 SCORE', value: '**' + analyzed.score + '%**', inline: true },
                            { name: '🎯 TP 1 (1.5R)', value: '**' + analyzed.aiSniper.tp1 + '**', inline: true },
                            { name: '🎯 TP 2 (2.5R)', value: '**' + analyzed.aiSniper.tp2 + '**', inline: true },
                            { name: '⚡ SPREAD / ATR', value: analyzed.spreadPoints + ' pts / ' + analyzed.aiSniper.atr, inline: true }
                        ],
                        footer: { text: 'XM Live • ' + analyzed.lastUpdate + ' (Giờ VN)' }
                    }]
                };

                await fetch(DISCORD_WEBHOOK_URL, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(discordPayload)
                });
            }
        }
        res.json({ success: true, signal: analyzed.aiSniper.signal });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.get('/api/test-discord', async (req, res) => {
    try {
        if (!DISCORD_WEBHOOK_URL || !DISCORD_WEBHOOK_URL.includes('/api/webhooks/')) {
            return res.status(400).json({ error: 'Chưa dán đúng link Webhook Discord vào dòng 8 của server.js' });
        }
        const r = await fetch(DISCORD_WEBHOOK_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                username: 'RadarAstro x AI Sniper V4.0',
                embeds: [{
                    title: '✅ KẾT NỐI DISCORD THÀNH CÔNG!',
                    description: 'Hệ thống RadarAstro x AI Sniper V4.0 đã sẵn sàng bắn tín hiệu Vàng (XM) về điện thoại của bạn.',
                    color: 1096065
                }]
            })
        });
        res.json({ success: r.ok, status: r.status });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.get('/api/status', async (req, res) => {
    try {
        const redisUrl = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
        const redisToken = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
        if (redisUrl && redisToken) {
            const r = await fetch(redisUrl, {
                method: 'POST',
                headers: {
                    Authorization: 'Bearer ' + redisToken,
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify(['GET', 'gold_radar_state'])
            });
            const json = await r.json();
            if (json && json.result) {
                return res.json(JSON.parse(json.result));
            }
        }
    } catch (e) {}
    res.json(defaultState);
});

app.get('*', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

if (require.main === module) {
    app.listen(PORT, () => console.log('Running on port ' + PORT));
}

module.exports = app;
