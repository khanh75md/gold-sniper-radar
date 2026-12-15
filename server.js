const express = require('express');
const cors = require('cors');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;
const API_SECRET_KEY = process.env.API_SECRET_KEY || 'XM_GOLD_SNIPER_2026';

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
    const { symbol, bid, ask, digits, h4, h1, m15 } = data;
    const point = Math.pow(10, -digits);
    const spreadPoints = Math.round((ask - bid) / point);

    const now = new Date();
    const vnTimeStr = now.toLocaleTimeString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' });
    const vnHour = Number(now.toLocaleTimeString('en-GB', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit' }));
    const isRollover = (vnHour >= 4 && vnHour < 7);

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

    if (h1Adx < 20) {
        radarTrend = 'SIDEWAY';
        radarNote = 'ADX H1 thấp (' + h1Adx.toFixed(1) + ' < 20) - Sóng yếu, dễ quét 2 đầu.';
    } else if (h4Trend === 'BULLISH' && h1Trend === 'BULLISH') {
        radarTrend = 'BUY_ONLY';
        radarNote = 'H4 & H1 đồng thuận Tăng mạnh. Chỉ canh lệnh BUY.';
    } else if (h4Trend === 'BEARISH' && h1Trend === 'BEARISH') {
        radarTrend = 'SELL_ONLY';
        radarNote = 'H4 & H1 đồng thuận Giảm mạnh. Chỉ canh lệnh SELL.';
    } else if (h1Trend === 'BULLISH' && h1Adx >= 25) {
        radarTrend = 'BUY_ONLY';
        radarNote = 'Sóng H1 Tăng mạnh (ADX > 25). Ưu tiên canh BUY.';
    } else if (h1Trend === 'BEARISH' && h1Adx >= 25) {
        radarTrend = 'SELL_ONLY';
        radarNote = 'Sóng H1 Giảm mạnh (ADX > 25). Ưu tiên canh SELL.';
    }

    const m15Closes = m15.map(c => c.close);
    const m15Ema20 = calculateEMA(m15Closes, 20).pop();
    const m15Ema50 = calculateEMA(m15Closes, 50).pop();
    const m15Atr = calculateATR(m15, 14);
    const m15Rsi = calculateRSI(m15Closes, 14);

    const cPrev = m15[m15.length - 3];
    const cClosed = m15[m15.length - 2];

    let sniperSignal = 'WAIT';
    let sniperReason = 'Đang chờ giá hồi về vùng EMA20-50 trên M15...';
    let entry = 0, sl = 0, tp1 = 0, tp2 = 0;
    let score = 0;

    if (h4Trend === h1Trend && h4Trend !== 'SIDEWAY') score += 40;
    if (h1Adx >= 22) score += 20;
    if (!isRollover && spreadPoints <= 35) score += 15;

    if (isRollover || spreadPoints > 45) {
        sniperSignal = 'BLOCKED';
        sniperReason = 'Cảnh báo Spread cao (' + spreadPoints + ' pts) hoặc giờ giao phiên. Tạm ngưng bóp cò.';
    } else if (radarTrend === 'BUY_ONLY') {
        if (h1Rsi > 75) {
            sniperSignal = 'WAIT';
            sniperReason = 'RSI H1 quá mua (' + h1Rsi.toFixed(1) + '). Chờ nhịp điều chỉnh.';
        } else {
            const touchedZone = cClosed.low <= m15Ema20 * 1.0005 && cClosed.close > m15Ema50;
            const bullishCandle = cClosed.close > cClosed.open && cClosed.close > cPrev.high;
            if (touchedZone && bullishCandle) {
                sniperSignal = 'BUY';
                sniperReason = 'Giá hồi chạm vùng hỗ trợ động M15 + Nến xác nhận bật tăng!';
                entry = ask;
                const slDist = Math.max(m15Atr * 1.5, (ask - cClosed.low) + m15Atr * 0.3);
                sl = Number((entry - slDist).toFixed(digits));
                tp1 = Number((entry + slDist * 1.5).toFixed(digits));
                tp2 = Number((entry + slDist * 2.5).toFixed(digits));
                score = Math.min(100, score + 25);
            } else {
                sniperReason = 'Đã bật đèn xanh BUY. Chờ nến M15 hồi về vùng ' + m15Ema50.toFixed(digits) + ' - ' + m15Ema20.toFixed(digits) + ' và đóng xanh.';
            }
        }
    } else if (radarTrend === 'SELL_ONLY') {
        if (h1Rsi < 25) {
            sniperSignal = 'WAIT';
            sniperReason = 'RSI H1 quá bán (' + h1Rsi.toFixed(1) + '). Chờ nhịp hồi kỹ thuật.';
        } else {
            const touchedZone = cClosed.high >= m15Ema20 * 0.9995 && cClosed.close < m15Ema50;
            const bearishCandle = cClosed.close < cClosed.open && cClosed.close < cPrev.low;
            if (touchedZone && bearishCandle) {
                sniperSignal = 'SELL';
                sniperReason = 'Giá hồi chạm vùng kháng cự động M15 + Nến xác nhận đảo chiều giảm!';
                entry = bid;
                const slDist = Math.max(m15Atr * 1.5, (cClosed.high - bid) + m15Atr * 0.3);
                sl = Number((entry + slDist).toFixed(digits));
                tp1 = Number((entry - slDist * 1.5).toFixed(digits));
                tp2 = Number((entry - slDist * 2.5).toFixed(digits));
                score = Math.min(100, score + 25);
            } else {
                sniperReason = 'Đã bật đèn xanh SELL. Chờ nến M15 hồi lên vùng ' + m15Ema20.toFixed(digits) + ' - ' + m15Ema50.toFixed(digits) + ' và đóng đỏ.';
            }
        }
    } else {
        sniperSignal = 'LOCKED';
        sniperReason = 'RadarAstro đang khóa do chưa rõ xu hướng lớn.';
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
            entry,
            sl,
            tp1,
            tp2,
            atr: Number(m15Atr.toFixed(digits)),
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
            await fetch(redisUrl, {
                method: 'POST',
                headers: {
                    Authorization: 'Bearer ' + redisToken,
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify(['SET', 'gold_radar_state', JSON.stringify(analyzed)])
            });
        }
        res.json({ success: true, signal: analyzed.aiSniper.signal });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: err.message, stack: err.stack });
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
