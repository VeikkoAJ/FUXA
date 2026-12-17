'use strict';

/**
 * GET /api/alarmsHistory query parameters: legacy start/end pass through unchanged,
 * limit/before/beforeSn/filter are parsed for paged loading, invalid values answer 400.
 */

const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const alarmsApi = require('../../api/alarms');

function get(server, path) {
    return new Promise((resolve, reject) => {
        http.get({ port: server.address().port, host: '127.0.0.1', path }, (res) => {
            let text = '';
            res.setEncoding('utf8');
            res.on('data', chunk => { text += chunk; });
            res.on('end', () => resolve({ statusCode: res.statusCode, body: text ? JSON.parse(text) : null }));
        }).on('error', reject);
    });
}

describe('alarms history API', function () {
    let server;
    let calls;

    beforeEach(async function () {
        calls = [];
        const runtime = {
            project: {},
            logger: { info() { }, warn() { }, error() { }, debug() { } },
            alarmsMgr: {
                getAlarmsHistory: (query, permission) => {
                    calls.push({ query, permission });
                    return Promise.resolve([{ name: 'alarm', sn: 1 }]);
                }
            }
        };
        alarmsApi.init(runtime, (req, res, next) => next(), () => 7);
        const app = express();
        app.use(alarmsApi.app());
        server = http.createServer(app);
        await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    });

    afterEach(async function () {
        await new Promise(resolve => server.close(resolve));
    });

    it('passes start and end through as before', async function () {
        const res = await get(server, '/api/alarmsHistory?start=1000&end=2000');

        assert.equal(res.statusCode, 200);
        assert.deepEqual(res.body, [{ name: 'alarm', sn: 1 }]);
        assert.deepEqual(calls, [{ query: { start: '1000', end: '2000' }, permission: 7 }]);
    });

    it('parses the page size, the cursor and the filter', async function () {
        const filter = encodeURIComponent(JSON.stringify({ priority: ['high'], group: 'pumps' }));
        const res = await get(server, `/api/alarmsHistory?limit=100&before=1710000000000&beforeSn=42&filter=${filter}`);

        assert.equal(res.statusCode, 200);
        assert.deepEqual(calls[0].query, {
            start: undefined,
            end: undefined,
            limit: 100,
            before: { ontime: 1710000000000, sn: 42 },
            filter: { priority: ['high'], group: 'pumps' }
        });
    });

    it('caps the page size', async function () {
        await get(server, '/api/alarmsHistory?limit=50000');

        assert.equal(calls[0].query.limit, 1000);
    });

    it('rejects invalid values without querying the history', async function () {
        const bad = ['limit=0', 'limit=abc', 'limit=10&before=abc', 'limit=10&before=1&beforeSn=x', 'filter=%7Bnot-json'];
        for (const query of bad) {
            const res = await get(server, `/api/alarmsHistory?${query}`);
            assert.equal(res.statusCode, 400, query);
            assert.equal(res.body.error, 'invalid_query', query);
        }
        assert.equal(calls.length, 0);
    });
});
