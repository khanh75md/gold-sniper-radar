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

    // Ngưỡng ADX chặt chẽ theo phiên (chỉ đánh khi sóng thực sự rõ nét)
    let sessionName = 'PHIÊN Á';
    let minAdxAligned = 16;   // Thuận cả H1 + M15 + M5
    let minAdxStandard = 20;  // Chỉ thuận H1
    let emaZoneMult = 0.25;   // Vùng hồi quanh EMA20 M5
    let maxOverExt = 0.70;    // Cấm vào lệnh nếu giá cách EMA20 quá 0.7 ATR

    if (vnHour >= 14 && vnHour < 19) {
        sessionName = 'PHIÊN ÂU';
        minAdxAligned = 18;
        minAdxStandard = 22;
        emaZoneMult = 0.30;
        maxOverExt = 0.85;
    } else if (vnHour >= 19 || vnHour < 4) {
        sessionName = 'PHIÊN MỸ';
        minAdxAligned = 20;
        minAdxStandard = 24;
        emaZoneMult = 0.35;
        maxOverExt = 1.00;
    } else if (isRollover) {
        sessionName = 'GIAO PHIÊN';
    }

    // 1. Khung H4: Lấy đỉnh/đáy 30 nến gần nhất làm mục tiêu TP2
    const h4Closes = h4.map(c => c.close);
    const h4Ema20 = calculateEMA(h4Closes, 20).pop();
    const h4Ema50 = calculateEMA(h4Closes, 50).pop();
    let h4Trend = h4Ema20 > h4Ema50 ? 'TĂNG' : (h4Ema20 < h4Ema50 ? 'GIẢM' : 'ĐI NGANG');

    const recentH4 = h4.slice(-30);
    const h4SwingHigh = Math.max(...recentH4.map(c => c.high));
    const h4SwingLow = Math.min(...recentH4.map(c => c.low));

    // 2. Phân tích H1, M15, M5
    const h1Closes = h1.map(c => c.close);
    const h1Ema20 = calculateEMA(h1Closes, 20).pop();
    const h1Ema50 = calculateEMA(h1Closes, 50).pop();
    const h1Last = h1Closes[h1Closes.length - 1];
    const h1Adx = calculateADX(h1, 14);
    const h1Rsi = calculateRSI(h1Closes, 14);

    let h1Trend = 'ĐI NGANG';
    if (h1Last > h1Ema20 && h1Ema20 > h1Ema50) h1Trend = 'TĂNG';
    else if (h1Last < h1Ema20 && h1Ema20 < h1Ema50) h1Trend = 'GIẢM';

    const m15Closes = m15.map(c => c.close);
    const m15Ema20 = calculateEMA(m15Closes, 20).pop();
    const m15Ema50 = calculateEMA(m15Closes, 50).pop();
    const m15Last = m15Closes[m15Closes.length - 1];
    const m15Adx = calculateADX(m15, 14);
    const m15Rsi = calculateRSI(m15Closes, 14);
    const m15Atr = calculateATR(m15, 14);

    let m15Trend = 'ĐI NGANG';
    if (m15Last > m15Ema20 && m15Ema20 > m15Ema50) m15Trend = 'TĂNG';
    else if (m15Last < m15Ema20 && m15Ema20 < m15Ema50) m15Trend = 'GIẢM';

    const hasM5 = Array.isArray(m5) && m5.length > 50;
    const m5Closes = hasM5 ? m5.map(c => c.close) : m15Closes;
    const m5Ema20 = calculateEMA(m5Closes, 20).pop();
    const m5Ema50 = calculateEMA(m5Closes, 50).pop();
    const m5Atr = hasM5 ? calculateATR(m5, 14) : m15Atr * 0.6;
    const c5Prev = hasM5 ? m5[m5.length - 3] : m15[m15.length - 3];
    const c5Closed = hasM5 ? m5[m5.length - 2] : m15[m15.length - 2];

    let m5Status = 'TRUNG TÍNH';
    if (c5Closed.close > m5Ema20 && m5Ema20 > m5Ema50) m5Status = 'TĂNG';
    else if (c5Closed.close < m5Ema20 && m5Ema20 < m5Ema50) m5Status = 'GIẢM';

    const all3Bullish = (h1Trend === 'TĂNG' && m15Trend === 'TĂNG' && m5Status === 'TĂNG');
    const all3Bearish = (h1Trend === 'GIẢM' && m15Trend === 'GIẢM' && m5Status === 'GIẢM');

        // --- TẦNG 1: RADARASTRO (THUẬN SÓNG H1 + ĐÓN ĐẢO CHIỀU MẠNH M15) ---
    let radarTrend = 'NO_TRADE';
    let isEarlyReversal = false;
    let radarNote = '[' + sessionName + '] H1 chưa rõ xu hướng hoặc ADX yếu (' + h1Adx.toFixed(1) + '/' + minAdxAligned + ').';

    // Đo biên độ cây nến M15 vừa đóng cửa để nhận diện cú bứt phá đảo chiều thật (tránh nhiễu đi ngang)
    const m15Closed = m15[m15.length - 2];
    const m15Body = Math.abs(m15Closed.close - m15Closed.open);
    const recentM15Box = m15.slice(-8, -2); // 6 nến M15 (1.5 giờ) trước đó
    const m15BoxHigh = Math.max(...recentM15Box.map(c => c.high));
    const m15BoxLow = Math.min(...recentM15Box.map(c => c.low));

    // Đảo chiều tăng mạnh M15: Nến M15 đóng cửa trên cả EMA20 & EMA50, phá đỉnh 6 nến trước, thân nến dài > 1.2 ATR và RSI > 55
    const strongEarlyBull = (h1Trend !== 'TĂNG')
        && (m15Closed.close > m15Ema20)
        && (m15Closed.close > m15Ema50)
        && (m15Closed.close > m15BoxHigh)
        && (m15Body >= m15Atr * 1.2)
        && (m15Rsi >= 55);

    // Đảo chiều giảm mạnh M15: Nến M15 đóng cửa dưới cả EMA20 & EMA50, thủng đáy 6 nến trước, thân nến dài > 1.2 ATR và RSI < 45
    const strongEarlyBear = (h1Trend !== 'GIẢM')
        && (m15Closed.close < m15Ema20)
        && (m15Closed.close < m15Ema50)
        && (m15Closed.close < m15BoxLow)
        && (m15Body >= m15Atr * 1.2)
        && (m15Rsi <= 45);

    if (all3Bullish && h1Adx >= minAdxAligned && m15Adx >= minAdxAligned) {
        radarTrend = 'BUY_ONLY';
        radarNote = '[' + sessionName + '] Thuận 3 khung H1+M15+M5 TĂNG (ADX H1: ' + h1Adx.toFixed(1) + ') • Đỉnh H4: ' + h4SwingHigh.toFixed(digits);
    } else if (all3Bearish && h1Adx >= minAdxAligned && m15Adx >= minAdxAligned) {
        radarTrend = 'SELL_ONLY';
        radarNote = '[' + sessionName + '] Thuận 3 khung H1+M15+M5 GIẢM (ADX H1: ' + h1Adx.toFixed(1) + ') • Đáy H4: ' + h4SwingLow.toFixed(digits);
    } else if (strongEarlyBull) {
        radarTrend = 'BUY_ONLY';
        isEarlyReversal = true;
        radarNote = '[' + sessionName + '] ⚡ BỨT PHÁ ĐẢO CHIỀU TĂNG M15 (Vượt ' + m15BoxHigh.toFixed(digits) + ' • RSI ' + m15Rsi.toFixed(1) + ')';
    } else if (strongEarlyBear) {
        radarTrend = 'SELL_ONLY';
        isEarlyReversal = true;
        radarNote = '[' + sessionName + '] ⚡ BỨT PHÁ ĐẢO CHIỀU GIẢM M15 (Thủng ' + m15BoxLow.toFixed(digits) + ' • RSI ' + m15Rsi.toFixed(1) + ')';
    } else if (h1Trend === 'TĂNG' && m15Trend !== 'GIẢM' && h1Adx >= minAdxStandard) {
        radarTrend = 'BUY_ONLY';
        radarNote = '[' + sessionName + '] Bám sóng chính H1 TĂNG (ADX ' + h1Adx.toFixed(1) + ') • Đỉnh H4: ' + h4SwingHigh.toFixed(digits);
    } else if (h1Trend === 'GIẢM' && m15Trend !== 'TĂNG' && h1Adx >= minAdxStandard) {
        radarTrend = 'SELL_ONLY';
        radarNote = '[' + sessionName + '] Bám sóng chính H1 GIẢM (ADX ' + h1Adx.toFixed(1) + ') • Đáy H4: ' + h4SwingLow.toFixed(digits);
    }

    let score = 20;
    if (radarTrend !== 'NO_TRADE') score += 30;
    if (all3Bullish || all3Bearish) score += 25;
    if (h1Adx >= minAdxStandard) score += 10;
    if (!isRollover && spreadPoints <= 40) score += 10;

    let sniperSignal = 'WAIT';
    let sniperReason = 'Đang rình điểm hồi về EMA20 M5...';
    let entry = 0, sl = 0, tp1 = 0, tp2 = 0;

    // Khóa nhiễu đi ngang: EMA20 và EMA50 M5 phải tách nhau tối thiểu 0.35 ATR
    const isM5Trending = Math.abs(m5Ema20 - m5Ema50) >= (m5Atr * 0.35);

    if (isRollover || spreadPoints > 50) {
        sniperSignal = 'BLOCKED';
        sniperReason = 'Spread XM đang giãn (' + spreadPoints + ' pts) hoặc giờ giao phiên. Tạm ngưng.';
    } else if (radarTrend === 'BUY_ONLY') {
        if (m5Status === 'TĂNG') score += 5;
        if (m15Rsi > 72) {
            sniperSignal = 'WAIT';
            sniperReason = '[' + sessionName + '] RSI M15 cao (' + m15Rsi.toFixed(1) + '). Không mua đuổi, chờ hồi.';
        } else {
            // Chỉ bắt nhịp Pullback chạm vùng EMA20 M5 và bật tăng xác nhận (bỏ đuổi giá Breakout)
            const pullbackBuy = isM5Trending
                && c5Closed.low <= m5Ema20 + (m5Atr * emaZoneMult)
                && c5Closed.close > m5Ema20
                && c5Closed.close > m5Ema50
                && c5Closed.close > c5Closed.open
                && (ask - m5Ema20) <= (m5Atr * maxOverExt);

            if (pullbackBuy) {
                sniperSignal = 'BUY';
                entry = ask;
                const slDist = Math.max(m5Atr * 2.0, (ask - c5Closed.low) + m5Atr * 0.4);
                sl = Number((entry - slDist).toFixed(digits));
                tp1 = Number((entry + slDist * 1.5).toFixed(digits));
                const h4Dist = h4SwingHigh - entry;
                tp2 = (h4Dist >= slDist * 2.0 && h4Dist <= slDist * 4.5) ? Number(h4SwingHigh.toFixed(digits)) : Number((entry + slDist * 2.5).toFixed(digits));
                sniperReason = '[' + sessionName + '] Chuẩn Pullback BUY tại EMA20 M5!';
                score = Math.min(98, score + 5);
         } else {
                entry = Number(Math.min(ask, m5Ema20).toFixed(digits));
                const slDist = m5Atr * 2.0;
                sl = Number((entry - slDist).toFixed(digits));
                tp1 = Number((entry + slDist * 1.5).toFixed(digits));
                const h4Dist = h4SwingHigh - entry;
                tp2 = (h4Dist >= slDist * 2.0 && h4Dist <= slDist * 4.5) ? Number(h4SwingHigh.toFixed(digits)) : Number((entry + slDist * 2.5).toFixed(digits));

                if (all3Bullish) {
                    sniperSignal = 'BUY_LIMIT';
                    sniperReason = '[' + sessionName + '] 🎯 THUẬN 3 KHUNG TĂNG • Đặt sẵn BUY LIMIT quanh EMA20 M5 (' + entry + ')';
                } else {
                    sniperSignal = 'WAIT';
                    sniperReason = !isM5Trending
                        ? '[' + sessionName + '] M5 đi ngang • Chờ tách sóng quanh ' + entry
                        : '[' + sessionName + '] Chờ M5 đồng thuận TĂNG & hồi về EMA20 (' + entry + ')';
                }
            }
        }
    } else if (radarTrend === 'SELL_ONLY') {
        if (m5Status === 'GIẢM') score += 5;
        if (m15Rsi < 28) {
            sniperSignal = 'WAIT';
            sniperReason = '[' + sessionName + '] RSI M15 thấp (' + m15Rsi.toFixed(1) + '). Không bán đuổi, chờ hồi.';
        } else {
            // Chỉ bắt nhịp Pullback chạm vùng EMA20 M5 và đảo chiều giảm xác nhận (bỏ đuổi giá Breakout)
            const pullbackSell = isM5Trending
                && c5Closed.high >= m5Ema20 - (m5Atr * emaZoneMult)
                && c5Closed.close < m5Ema20
                && c5Closed.close < m5Ema50
                && c5Closed.close < c5Closed.open
                && (m5Ema20 - bid) <= (m5Atr * maxOverExt);

            if (pullbackSell) {
                sniperSignal = 'SELL';
                entry = bid;
                const slDist = Math.max(m5Atr * 2.0, (c5Closed.high - bid) + m5Atr * 0.4);
                sl = Number((entry + slDist).toFixed(digits));
                tp1 = Number((entry - slDist * 1.5).toFixed(digits));
                const h4Dist = entry - h4SwingLow;
                tp2 = (h4Dist >= slDist * 2.0 && h4Dist <= slDist * 4.5) ? Number(h4SwingLow.toFixed(digits)) : Number((entry - slDist * 2.5).toFixed(digits));
                sniperReason = '[' + sessionName + '] Chuẩn Pullback SELL tại EMA20 M5!';
                score = Math.min(98, score + 5);
         } else {
                entry = Number(Math.max(bid, m5Ema20).toFixed(digits));
                const slDist = m5Atr * 2.0;
                sl = Number((entry + slDist).toFixed(digits));
                tp1 = Number((entry - slDist * 1.5).toFixed(digits));
                const h4Dist = entry - h4SwingLow;
                tp2 = (h4Dist >= slDist * 2.0 && h4Dist <= slDist * 4.5) ? Number(h4SwingLow.toFixed(digits)) : Number((entry - slDist * 2.5).toFixed(digits));

                if (all3Bearish) {
                    sniperSignal = 'SELL_LIMIT';
                    sniperReason = '[' + sessionName + '] 🎯 THUẬN 3 KHUNG GIẢM • Đặt sẵn SELL LIMIT quanh EMA20 M5 (' + entry + ')';
                } else {
                    sniperSignal = 'WAIT';
                    sniperReason = !isM5Trending
                        ? '[' + sessionName + '] M5 đi ngang • Chờ tách sóng quanh ' + entry
                        : '[' + sessionName + '] Chờ M5 đồng thuận GIẢM & hồi về EMA20 (' + entry + ')';
                }
            }
        }
    } else {
        sniperSignal = 'LOCKED';
        sniperReason = '[' + sessionName + '] H1 & M15 chưa đồng thuận xu hướng rõ ràng • Đứng ngoài.';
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
            h4Trend: h4Trend + ' (Đỉnh:' + h4SwingHigh.toFixed(0) + ' / Đáy:' + h4SwingLow.toFixed(0) + ')',
            h1Trend,
            m15Trend,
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
        const webhookUrl = process.env.DISCORD_WEBHOOK_URL || (typeof DISCORD_WEBHOOK_URL !== 'undefined' ? DISCORD_WEBHOOK_URL : '');

        let discordStatus = 'NO_REDIS';
        
        if (redisUrl && redisToken) {
            let prevSignal = 'LOCKED';
            let prevEntry = 0;
            let lastDiscordTime = 0;
            let lastCandleSlot = 0;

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
                    prevEntry = oldData.aiSniper ? (Number(oldData.aiSniper.entry) || 0) : 0;
                    lastDiscordTime = oldData.lastDiscordTime || 0;
                    lastCandleSlot = oldData.lastCandleSlot || 0;
                }
            } catch (e) {}

            const nowMs = Date.now();
            const COOLDOWN_MS = 15 * 60 * 1000; // 15 phút (1 cây nến M15)
            const currentCandleSlot = Math.floor(nowMs / COOLDOWN_MS);

            const sig = analyzed.aiSniper ? analyzed.aiSniper.signal : 'WAIT';
            const currentEntry = Number(analyzed.aiSniper?.entry) || 0;
            const currentAtr = Number(analyzed.aiSniper?.atr) || 1;

         const isActionableSignal = (sig === 'BUY' || sig === 'SELL' || sig === 'BUY_LIMIT' || sig === 'SELL_LIMIT');
            const isOppositeSignal = (sig.includes('BUY') && prevSignal.includes('SELL')) || (sig.includes('SELL') && prevSignal.includes('BUY'));
            const isTriggeredFromLimit = (sig === 'BUY' && prevSignal === 'BUY_LIMIT') || (sig === 'SELL' && prevSignal === 'SELL_LIMIT');
            const priceMovedEnough = Math.abs(currentEntry - prevEntry) >= (currentAtr * 0.8);
            const passed3Candles = (currentCandleSlot - lastCandleSlot) >= 3;

            const shouldSendDiscord = isActionableSignal && (
                lastDiscordTime === 0 || 
                isOppositeSignal || 
                isTriggeredFromLimit ||
                (currentCandleSlot > lastCandleSlot && priceMovedEnough) || 
                passed3Candles
            );

            if (shouldSendDiscord) {
                analyzed.lastDiscordTime = nowMs;
                analyzed.lastCandleSlot = currentCandleSlot;
            } else {
                analyzed.lastDiscordTime = lastDiscordTime;
                analyzed.lastCandleSlot = lastCandleSlot;
                discordStatus = !isActionableSignal 
                    ? `WAITING_${sig}` 
                    : `ANTI_DUPLICATE_ZONE`;
            }

            await fetch(redisUrl, {
                method: 'POST',
                headers: { Authorization: 'Bearer ' + redisToken, 'Content-Type': 'application/json' },
                body: JSON.stringify(['SET', 'gold_radar_state', JSON.stringify(analyzed)])
            });

            if (shouldSendDiscord) {
                if (!webhookUrl || !webhookUrl.includes('/api/webhooks/')) {
                    discordStatus = 'ERROR_INVALID_WEBHOOK_URL';
                } else {
                    const isBuy = sig.includes('BUY');
                    const isLimit = sig.includes('LIMIT');
                    const titlePrefix = isLimit 
                        ? (isBuy ? '⏳ GỢI Ý ĐẶT BUY LIMIT (' : '⏳ GỢI Ý ĐẶT SELL LIMIT (')
                        : (isBuy ? '🚀 BÓP CÒ BUY NGAY (' : '🔻 BÓP CÒ SELL NGAY (');
                    const embedColor = isLimit ? 16753920 : (isBuy ? 1096065 : 15679556);

                    const discordPayload = {
                        username: 'RadarAstro x AI Sniper V4.0',
                        embeds: [{
                            title: titlePrefix + (analyzed.symbol || 'GOLD.i#') + ')',
                            description: String(analyzed.aiSniper?.reason || 'Tín hiệu xác nhận'),
                            color: embedColor,
                            fields: [
                                { name: '📍 ENTRY', value: '**' + (analyzed.aiSniper?.entry ?? 'N/A') + '**', inline: true },
                                { name: '🛑 STOP LOSS', value: '**' + (analyzed.aiSniper?.sl ?? 'N/A') + '**', inline: true },
                                { name: '📊 SCORE', value: '**' + (analyzed.score ?? 0) + '%**', inline: true },
                                { name: '🎯 TP 1 (1.5R)', value: '**' + (analyzed.aiSniper?.tp1 ?? 'N/A') + '**', inline: true },
                                { name: '🎯 TP 2 (2.5R)', value: '**' + (analyzed.aiSniper?.tp2 ?? 'N/A') + '**', inline: true },
                                { name: '⚡ SPREAD / ATR', value: (analyzed.spreadPoints ?? 0) + ' pts / ' + (analyzed.aiSniper?.atr ?? 0), inline: true }
                            ],
                            footer: { text: 'XM Live • ' + (analyzed.lastUpdate || 'Live') + ' (Giờ VN)' }
                        }]
                    };

                    const discordRes = await fetch(webhookUrl, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify(discordPayload)
                    });

                    discordStatus = discordRes.ok ? 'SENT_OK' : `DISCORD_ERR_${discordRes.status}`;
                }
            }
        }
        res.json({ success: true, signal: analyzed.aiSniper?.signal, discordStatus });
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
