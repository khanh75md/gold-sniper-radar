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
        
        if (!redisUrl || !redisToken) {
            return res.status(500).json({ error: 'Chưa nhận được biến môi trường Redis trên Vercel' });
        }

        const upstashRes = await fetch(redisUrl, {
            method: 'POST',
            headers: {
                Authorization: 'Bearer ' + redisToken,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify(['SET', 'gold_radar_state', JSON.stringify(analyzed)])
        });

        const upstashData = await upstashRes.json();
        res.json({ success: true, signal: analyzed.aiSniper.signal, redis: upstashData });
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
