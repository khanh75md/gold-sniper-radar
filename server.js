const express = require('express');
const cors = require('cors');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;
const API_SECRET_KEY = process.env.API_SECRET_KEY || 'XM_GOLD_SNIPER_2026';
const DISCORD_WEBHOOK_URL = process.env.DISCORD_WEBHOOK_URL || '';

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
    aiSniper: { signal: 'WAIT', reason: 'Chưa có dữ liệu nến từ MT5', m5Status: 'NEUTRAL', entry: 0, sl: 0, tp1: 0, tp2: 0, atr: 0 },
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

    // 1. Phân tích H4 (Chỉ dùng để tham khảo & lấy đỉnh/đáy làm TP2 xa)
    const h4Closes = h4.map(c => c.close);
    const h4Ema20 = calculateEMA(h4Closes, 20).pop();
    const h4Ema50 = calculateEMA(h4Closes, 50).pop();
    let h4Trend = h4Ema20 > h4Ema50 ? 'BULLISH' : (h4Ema20 < h4Ema50 ? 'BEARISH' : 'SIDEWAY');

    const recentH4 = h4.slice(-30);
    const h4SwingHigh = Math.max(...recentH4.map(c => c.high));
    const h4SwingLow = Math.min(...recentH4.map(c => c.low));

    // 2. Phân tích H1 & M15 (Bộ lọc chính)
    const h1Closes = h1.map(c => c.close);
    const h1Ema20 = calculateEMA(h1Closes, 20).pop();
    const h1Ema50 = calculateEMA(h1Closes, 50).pop();
    const h1Last = h1Closes[h1Closes.length - 1];
    const h1Adx = calculateADX(h1, 14);
    const h1Rsi = calculateRSI(h1Closes, 14);

    let h1Trend = 'SIDEWAY';
    if (h1Last > h1Ema50 && h1Ema20 > h1Ema50) h1Trend = 'BULLISH';
    else if (h1Last < h1Ema50 && h1Ema20 < h1Ema50) h1Trend = 'BEARISH';

    const m15Closes = m15.map(c => c.close);
    const m15Ema20 = calculateEMA(m15Closes, 20).pop();
    const m15Ema50 = calculateEMA(m15Closes, 50).pop();
    const m15Last = m15Closes[m15Closes.length - 1];
    const m15Adx = calculateADX(m15, 14);
    const m15Rsi = calculateRSI(m15Closes, 14);
    const m15Atr = calculateATR(m15, 14);

    let m15Trend = 'SIDEWAY';
    if (m15Last > m15Ema20 && m15Ema20 > m15Ema50) m15Trend = 'BULLISH';
    else if (m15Last < m15Ema20 && m15Ema20 < m15Ema50) m15Trend = 'BEARISH';

    // --- TẦNG 1: RADARASTRO (KHÔNG BỊ H4 KHÓA) ---
    let radarTrend = 'NO_TRADE';
    let radarNote = 'H1 & M15 đang tích lũy hẹp, chờ phá vỡ biên độ.';

    if (h1Trend === 'BULLISH' && h1Adx >= 16) {
        radarTrend = 'BUY_ONLY';
        radarNote = 'H1 Tăng (ADX ' + h1Adx.toFixed(1) + ') • Đỉnh H4 mục tiêu: ' + h4SwingHigh.toFixed(digits);
    } else if (h1Trend === 'BEARISH' && h1Adx >= 16) {
        radarTrend = 'SELL_ONLY';
        radarNote = 'H1 Giảm (ADX ' + h1Adx.toFixed(1) + ') • Đáy H4 mục tiêu: ' + h4SwingLow.toFixed(digits);
    } else if (m15Trend === 'BULLISH' && m15Adx >= 18) {
        radarTrend = 'BUY_ONLY';
        radarNote = 'Sóng M15 Tăng (ADX ' + m15Adx.toFixed(1) + ') • Đỉnh H4 mục tiêu: ' + h4SwingHigh.toFixed(digits);
    } else if (m15Trend === 'BEARISH' && m15Adx >= 18) {
        radarTrend = 'SELL_ONLY';
        radarNote = 'Sóng M15 Giảm (ADX ' + m15Adx.toFixed(1) + ') • Đáy H4 mục tiêu: ' + h4SwingLow.toFixed(digits);
    }

    // --- TẦNG 2: AI SNIPER V4.0 (M5 TRIGGER + TP2 THEO H4) ---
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

    let score = 25;
    if (radarTrend !== 'NO_TRADE') score += 35;
    if (h1Adx >= 18 || m15Adx >= 20) score += 15;
    if (!isRollover && spreadPoints <= 40) score += 10;

    let sniperSignal = 'WAIT';
    let sniperReason = 'Đang rình điểm bóp cò trên khung M5...';
    let entry = 0, sl = 0, tp1 = 0, tp2 = 0;

    if (isRollover || spreadPoints > 50) {
        sniperSignal = 'BLOCKED';
        sniperReason = 'Spread XM đang giãn (' + spreadPoints + ' pts) hoặc giờ giao phiên. Tạm ngưng.';
    } else if (radarTrend === 'BUY_ONLY') {
        if (m5Status === 'BULLISH') score += 5;
        if (m15Rsi > 78) {
            sniperSignal = 'WAIT';
            sniperReason = 'RSI M15 quá mua (' + m15Rsi.toFixed(1) + '). Chờ nhịp hồi nhẹ.';
        } else {
            const pullbackBuy = c5Closed.low <= m5Ema20 + (m5Atr * 0.3) && c5Closed.close > m5Ema50 && c5Closed.close > c5Closed.open;
            const momentumBuy = c5Closed.close > m5Ema20 && c5Closed.close > c5Closed.open && c5Closed.close > c5Prev.high && m5Status === 'BULLISH';

            if (pullbackBuy || momentumBuy) {
                sniperSignal = 'BUY';
                entry = ask;
                const slDist = Math.max(m5Atr * 1.8, (ask - c5Closed.low) + m5Atr * 0.3);
                sl = Number((entry - slDist).toFixed(digits));
                tp1 = Number((entry + slDist * 1.5).toFixed(digits));

                // Tính TP2 theo đỉnh H4 nếu nằm trong khoảng hợp lý (2.0R - 4.5R)
                const h4Dist = h4SwingHigh - entry;
                if (h4Dist >= slDist * 2.0 && h4Dist <= slDist * 4.5) {
                    tp2 = Number(h4SwingHigh.toFixed(digits));
                    sniperReason = (pullbackBuy ? 'M5 hồi bật tăng!' : 'M5 bứt phá tăng!') + ' TP2 chốt tại đỉnh H4.';
                } else {
                    tp2 = Number((entry + slDist * 2.5).toFixed(digits));
                    sniperReason = pullbackBuy ? 'M5 hồi chạm hỗ trợ động và bật nến xanh xác nhận!' : 'M5 bứt phá tiếp diễn xu hướng Tăng!';
                }
                score = Math.min(98, score + 10);
            } else {
                sniperReason = 'Đèn xanh BUY: Chờ nến M5 hồi về quanh ' + m5Ema20.toFixed(digits) + ' hoặc đóng xanh vượt ' + c5Prev.high.toFixed(digits);
            }
        }
    } else if (radarTrend === 'SELL_ONLY') {
        if (m5Status === 'BEARISH') score += 5;
        if (m15Rsi < 22) {
            sniperSignal = 'WAIT';
            sniperReason = 'RSI M15 quá bán (' + m15Rsi.toFixed(1) + '). Chờ nhịp hồi nhẹ.';
        } else {
            const pullbackSell = c5Closed.high >= m5Ema20 - (m5Atr * 0.3) && c5Closed.close < m5Ema50 && c5Closed.close < c5Closed.open;
            const momentumSell = c5Closed.close < m5Ema20 && c5Closed.close < c5Closed.open && c5Closed.close < c5Prev.low && m5Status === 'BEARISH';

            if (pullbackSell || momentumSell) {
                sniperSignal = 'SELL';
                entry = bid;
                const slDist = Math.max(m5Atr * 1.8, (c5Closed.high - bid) + m5Atr * 0.3);
                sl = Number((entry + slDist).toFixed(digits));
                tp1 = Number((entry - slDist * 1.5).toFixed(digits));

                // Tính TP2 theo đáy H4 nếu nằm trong khoảng hợp lý (2.0R - 4.5R)
                const h4Dist = entry - h4SwingLow;
                if (h4Dist >= slDist * 2.0 && h4Dist <= slDist * 4.5) {
                    tp2 = Number(h4SwingLow.toFixed(digits));
                    sniperReason = (pullbackSell ? 'M5 hồi đảo chiều giảm!' : 'M5 phá đáy giảm!') + ' TP2 chốt tại đáy H4.';
                } else {
                    tp2 = Number((entry - slDist * 2.5).toFixed(digits));
                    sniperReason = pullbackSell ? 'M5 hồi chạm kháng cự động và đảo chiều giảm!' : 'M5 phá đáy tiếp diễn xu hướng Giảm!';
                }
                score = Math.min(98, score + 10);
            } else {
                sniperReason = 'Đèn xanh SELL: Chờ nến M5 hồi lên quanh ' + m5Ema20.toFixed(digits) + ' hoặc đóng đỏ phá ' + c5Prev.low.toFixed(digits);
            }
        }
    } else {
        sniperSignal = 'LOCKED';
        sniperReason = 'Cả H1 (ADX ' + h1Adx.toFixed(1) + ') và M15 (ADX ' + m15Adx.toFixed(1) + ') đều đang đi ngang hẹp.';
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
            h4Trend: h4Trend + ' (H:' + h4SwingHigh.toFixed(0) + '/L:' + h4SwingLow.toFixed(0) + ')',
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
            return res.status(400).json({ error: 'Chưa nhận được biến DISCORD_WEBHOOK_URL' });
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
                headers: { Authorization: 'Bearer ' + redisToken, 'Content-Type': 'application/json' },
                body: JSON.stringify(['GET', 'gold_radar_state'])
            });
            const json = await r.json();
            if (json && json.result) return res.json(JSON.parse(json.result));
        }
    } catch (e) {}
    res.json(defaultState);
});

app.get('*', (req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));

if (require.main === module) app.listen(PORT, () => console.log('Running on port ' + PORT));

module.exports = app;
