const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const ts = require('typescript');
const rxjs = require('rxjs');
const operators = require('rxjs/operators');

function load(relative) {
    const filename = path.join(__dirname, '../src/app', relative);
    const { outputText, diagnostics } = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
        fileName: filename,
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
        reportDiagnostics: true
    });
    assert.equal(diagnostics.length, 0);
    const exports = {};
    const imports = { 'rxjs': rxjs, 'rxjs/operators': operators };
    vm.runInNewContext(outputText, { exports, require: name => imports[name] || {} }, { filename });
    return exports;
}

const { AlarmHistoryLoader, mergeAlarmHistory } = load('alarms/alarm-history-loader.ts');

function alarm(sn, ontime, status = 'N') {
    return { sn, ontime, name: `alarm-${sn}`, type: 'high', status };
}

/** Fake server: the stored history, newest first, answers like /api/alarmsHistory */
function createServer(stored) {
    const server = {
        stored,
        queries: [],
        query(query) {
            server.queries.push(query);
            const sorted = [...server.stored].sort((a, b) => (b.ontime - a.ontime) || (b.sn - a.sn));
            const older = query.before
                ? sorted.filter(a => a.ontime < query.before.ontime || (a.ontime === query.before.ontime && a.sn < query.before.sn))
                : sorted;
            return rxjs.of(older.slice(0, query.limit));
        }
    };
    return server;
}

/** Last emitted value, copied out of the sandbox realm so deepEqual compares values only */
function last(observable) {
    let value;
    observable.subscribe(v => value = v);
    return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

function range(from, to) {
    const result = [];
    for (let sn = from; sn <= to; sn++) {
        result.push(alarm(sn, 1000 + sn));
    }
    return result;
}

test('reload reads the newest page, loadMore the next older page until all is loaded', () => {
    const server = createServer(range(1, 5));
    const loader = new AlarmHistoryLoader(q => server.query(q), null, 2);

    assert.deepEqual(last(loader.reload()).map(a => a.sn), [5, 4]);
    assert.equal(loader.hasMore, true);
    assert.deepEqual({ ...server.queries[0] }, { limit: 2, filter: undefined, before: undefined });

    assert.deepEqual(last(loader.loadMore()).map(a => a.sn), [5, 4, 3, 2]);
    assert.deepEqual({ ...server.queries[1].before }, { ontime: 1004, sn: 4 });
    assert.deepEqual(last(loader.loadMore()).map(a => a.sn), [5, 4, 3, 2, 1]);
    assert.equal(loader.hasMore, false);

    assert.equal(last(loader.loadMore()), undefined);
    assert.equal(server.queries.length, 3);
});

test('loadMore does not start a second request while one is pending', () => {
    const pending = new rxjs.Subject();
    let calls = 0;
    const loader = new AlarmHistoryLoader(() => { calls++; return pending; }, null, 2);
    loader.items = range(1, 2);

    loader.loadMore().subscribe();
    assert.equal(loader.loadingMore, true);
    loader.loadMore().subscribe();
    assert.equal(calls, 1);

    pending.next([]);
    pending.complete();
    assert.equal(loader.loadingMore, false);
    assert.equal(loader.hasMore, false);
});

test('refresh adds new alarms on top and updates the newest page, keeping older loaded pages', () => {
    const server = createServer(range(1, 6));
    const loader = new AlarmHistoryLoader(q => server.query(q), null, 2);
    last(loader.reload());
    last(loader.loadMore());
    assert.deepEqual(JSON.parse(JSON.stringify(loader.items.map(a => a.sn))), [6, 5, 4, 3]);

    // alarm 6 went off, alarm 7 is new
    server.stored = [...range(1, 5), alarm(6, 1006, 'NF'), alarm(7, 1007)];
    const items = last(loader.refresh());

    assert.deepEqual(items.map(a => [a.sn, a.status]), [[7, 'N'], [6, 'NF'], [5, 'N'], [4, 'N'], [3, 'N']]);
    assert.equal(loader.hasMore, true);
});

test('refresh starts over when more new alarms came than fit in one page', () => {
    const server = createServer(range(1, 4));
    const loader = new AlarmHistoryLoader(q => server.query(q), null, 2);
    last(loader.reload());
    last(loader.loadMore());
    last(loader.loadMore());
    assert.equal(loader.hasMore, false);

    server.stored = range(1, 9);
    assert.deepEqual(last(loader.refresh()).map(a => a.sn), [9, 8]);
    assert.equal(loader.hasMore, true);
    assert.deepEqual(last(loader.loadMore()).map(a => a.sn), [9, 8, 7, 6]);
});

test('the filter is sent with every page', () => {
    const server = createServer(range(1, 3));
    const filter = { priority: ['high'], text: 'pump', group: '', tagIds: [] };
    const loader = new AlarmHistoryLoader(q => server.query(q), filter, 2);
    last(loader.reload());
    last(loader.loadMore());
    last(loader.refresh());

    assert.deepEqual(server.queries.map(q => q.filter), [filter, filter, filter]);
});

test('mergeAlarmHistory keeps one entry per sn, newest first, equal times by sn', () => {
    const merged = mergeAlarmHistory([alarm(1, 1000), alarm(2, 1000, 'N')], [alarm(2, 1000, 'NA'), alarm(3, 999)]);

    assert.deepEqual(JSON.parse(JSON.stringify(merged.map(a => [a.sn, a.status]))), [[2, 'NA'], [1, 'N'], [3, 'N']]);
});
