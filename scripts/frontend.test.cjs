const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { JSDOM } = require('jsdom');

function setup() {
    const html = fs.readFileSync('src/main/webapp/index.html', 'utf8');
    const dom = new JSDOM(html, { runScripts: 'outside-only', url: 'https://example.test/' });
    const { window } = dom;
    const timers = new Map();
    let id = 0;
    let now = 0;
    window.setTimeout = (callback, delay) => { timers.set(++id, { callback, delay: now + delay }); return id; };
    window.clearTimeout = id => timers.delete(id);
    window.HTMLElement.prototype.scrollIntoView = () => {};
    vm.runInContext(fs.readFileSync('src/main/webapp/assets/app.js', 'utf8'), dom.getInternalVMContext());
    window.document.getElementById('threadCountSelect').value = '5';
    const run = code => vm.runInContext(code, dom.getInternalVMContext());
    function flush() {
        let steps = 0;
        while (timers.size) {
            assert.ok(++steps < 1000, 'Timer work must be bounded');
            const [key, task] = [...timers].sort((a, b) => a[1].delay - b[1].delay)[0];
            timers.delete(key);
            now = task.delay;
            task.callback();
        }
    }
    return { window, run, flush, timers };
}

test('theater renders all 148 seats and control handlers work', () => {
    const { window, run } = setup();
    assert.equal(window.document.querySelectorAll('.seat').length, 148);
    window.document.getElementById('seat-D8').click();
    assert.equal(run('userSelected.size'), 1);
    window.document.getElementById('bookSelected').click();
    assert.equal(run('stats.booked'), 1);
    assert.equal(run('seatsDB.D8.booked'), true);
});

test('log payloads render literally without creating executable elements', () => {
    const { window, run } = setup();
    const attack = '<img src=x onerror="alert(1)"><script>alert(1)</script>';
    run(`logConsole(${JSON.stringify(attack)})`);
    const box = window.document.getElementById('consoleBox');
    assert.equal(box.querySelectorAll('img, script').length, 0);
    assert.ok(box.textContent.includes(attack));
});

test('log history is bounded to 500 entries', () => {
    const { window, run } = setup();
    run('for (let i = 0; i < 1000; i++) logConsole(String(i));');
    assert.equal(window.document.getElementById('consoleBox').childElementCount, 500);
});

test('safe collision has one winner and rejects other attempts', () => {
    const { run, flush } = setup();
    run('simulateSingleSeatCollision()'); flush();
    assert.equal(run('stats.booked'), 1);
    assert.equal(run('stats.rejected'), 4);
    assert.equal(run('stats.corrupted'), 0);
});

test('repeated clicks cannot enqueue overlapping simulations', () => {
    const { run, timers, flush } = setup();
    run('for (let i = 0; i < 1000; i++) simulateSingleSeatCollision()');
    assert.equal(timers.size, 1);
    flush(); assert.equal(run('stats.booked'), 1);
});

test('manual booking during a safe simulation cannot overwrite its owner', () => {
    const { run, flush } = setup();
    run("simulateSingleSeatCollision(); toggleManualSeat('D8'); bookSelectedSeats()"); flush();
    assert.equal(run('seatsDB.D8.owner'), 'Manual_User');
    assert.equal(run('stats.booked'), 1);
    assert.equal(run('stats.rejected'), 5);
});

test('reset cancels pending callbacks for both simulation types', () => {
    for (const simulation of ['simulateSingleSeatCollision', 'simulateFlashSaleRush']) {
        const { window, run, timers, flush } = setup();
        run(`${simulation}()`);
        assert.ok(timers.size > 0);
        window.document.getElementById('resetHall').click();
        assert.equal(timers.size, 0);
        flush();
        assert.equal(run('Object.values(seatsDB).filter(s => s.booked).length'), 0);
        assert.equal(run('stats.booked'), 0);
    }
});

test('intentionally unsafe local demo is still isolated and resettable', () => {
    const { window, run, flush } = setup();
    window.document.getElementById('syncModeSelect').value = 'unsafe';
    run('simulateSingleSeatCollision()'); flush();
    assert.equal(run('stats.corrupted'), 1);
    run('resetTheater()');
    assert.equal(run('stats.corrupted'), 0);
});

test('document uses local assets and has no inline script or event handlers', () => {
    const { window } = setup();
    const doc = window.document;
    assert.ok(doc.querySelector('meta[http-equiv="Content-Security-Policy"]').content.includes("script-src 'self'"));
    for (const script of doc.scripts) {
        assert.ok(script.getAttribute('src').startsWith('assets/'));
        assert.equal(script.textContent.trim(), '');
    }
    for (const el of doc.querySelectorAll('*')) for (const attr of el.attributes) {
        assert.ok(!/^on/i.test(attr.name), attr.name);
    }
});

test('reservation controls enable on selection and clear without booking', () => {
    const { window, run } = setup();
    const doc = window.document;
    assert.equal(doc.getElementById('bookSelected').disabled, true);
    doc.getElementById('seat-D8').click();
    assert.equal(doc.getElementById('bookSelected').disabled, false);
    assert.equal(doc.getElementById('seat-D8').getAttribute('aria-pressed'), 'true');
    doc.getElementById('clearSelection').click();
    assert.equal(run('userSelected.size'), 0);
    assert.equal(doc.getElementById('bookSelected').disabled, true);
    assert.equal(run('seatsDB.D8.booked'), false);
});

test('experiment button exposes running state and selects an available next target', () => {
    const { window, flush } = setup();
    const doc = window.document;
    doc.getElementById('simulateCollision').click();
    assert.equal(doc.getElementById('simulateCollision').disabled, true);
    assert.equal(doc.getElementById('simulateRush').disabled, true);
    flush();
    assert.equal(doc.getElementById('simulateCollision').disabled, false);
    assert.notEqual(doc.getElementById('targetSeatSelect').value, 'D8');
    assert.equal(doc.getElementById('seat-D8').disabled, true);
    assert.ok(doc.getElementById('resultSummary').textContent.includes('4 were rejected'));
});

test('reset cancels running state and restores usable controls', () => {
    const { window, timers } = setup();
    const doc = window.document;
    doc.getElementById('simulateRush').click();
    doc.getElementById('resetHall').click();
    assert.equal(timers.size, 0);
    assert.equal(doc.getElementById('simulateCollision').disabled, false);
    assert.equal(doc.getElementById('targetSeatSelect').value, 'D8');
    assert.equal(doc.getElementById('bookSelected').disabled, true);
});

test('teacher can pause and step through one booking and nine rejections', () => {
    const { window, run, timers } = setup();
    const doc = window.document;
    doc.getElementById('threadCountSelect').value = '10';
    doc.getElementById('simulateCollision').click();
    assert.equal(doc.querySelectorAll('.request-card').length, 10);
    doc.getElementById('pauseDemo').click();
    assert.equal(timers.size, 0);
    doc.getElementById('nextDemo').click();
    assert.equal(doc.querySelectorAll('#requestCards [data-state="checking"]').length, 1);
    assert.equal(doc.querySelectorAll('#requestCards [data-state="waiting"]').length, 9);
    assert.equal(run('stats.booked'), 0);
    doc.getElementById('nextDemo').click();
    assert.equal(run('stats.booked'), 1);
    assert.equal(run('stats.rejected'), 0);
    assert.ok(doc.getElementById('demoAvailability').textContent.includes('true'));
    for (let i = 0; i < 18; i++) doc.getElementById('nextDemo').click();
    assert.equal(doc.querySelectorAll('#requestCards [data-state="booked"]').length, 1);
    assert.equal(doc.querySelectorAll('#requestCards [data-state="rejected"]').length, 9);
    assert.equal(run('stats.rejected'), 9);
    assert.equal(doc.getElementById('nextDemo').disabled, true);
    assert.equal(timers.size, 0);
});

test('unsafe walkthrough shows stale reads before duplicate booking claims', () => {
    const { window, run } = setup();
    const doc = window.document;
    doc.getElementById('syncModeSelect').value = 'unsafe';
    doc.getElementById('simulateCollision').click();
    doc.getElementById('nextDemo').click();
    assert.equal(doc.querySelectorAll('#requestCards [data-state="checking"]').length, 5);
    assert.equal(run('stats.booked'), 0);
    doc.getElementById('nextDemo').click();
    assert.equal(run('stats.corrupted'), 0);
    doc.getElementById('nextDemo').click();
    assert.equal(run('stats.corrupted'), 1);
    assert.equal(doc.querySelectorAll('#requestCards [data-state="conflict"]').length, 2);
});

test('resume restarts playback and reset cancels all walkthrough steps', () => {
    const { window, flush, timers, run } = setup();
    const doc = window.document;
    doc.getElementById('simulateCollision').click();
    doc.getElementById('pauseDemo').click();
    assert.equal(timers.size, 0);
    doc.getElementById('pauseDemo').click();
    assert.equal(timers.size, 1);
    doc.getElementById('resetHall').click();
    flush();
    assert.equal(run('stats.booked'), 0);
    assert.equal(doc.querySelectorAll('.request-card').length, 0);
    assert.equal(doc.getElementById('nextDemo').disabled, true);
});

test('map multi-selection and single experiment target remain independent', () => {
    const {window, run} = setup(); const d = window.document;
    for (const id of ['D8','E7','E8','E9','E10','E11']) d.getElementById(`seat-${id}`).click();
    d.getElementById('targetSeatSelect').value = 'A3';
    d.getElementById('targetSeatSelect').dispatchEvent(new window.Event('change'));
    assert.equal(run('userSelected.size'), 6);
    assert.equal(run('stats.booked'), 0);
    assert.equal(d.getElementById('targetSeatSelect').multiple, false);
    d.getElementById('bookSelected').click();
    assert.equal(run('stats.booked'), 6);
    assert.equal(run('seatsDB.A3.booked'), false);
    assert.equal(run('userSelected.size'), 0);
});

test('manual booking limit is ten and deselection makes room', () => {
    const {window, run} = setup(); const d = window.document;
    for (let i=1;i<=10;i++) d.getElementById(`seat-A${i}`).click();
    d.getElementById('seat-B1').click();
    assert.equal(run('userSelected.size'),10);
    assert.equal(run("userSelected.has('B1')"),false);
    d.getElementById('seat-A1').click(); d.getElementById('seat-B1').click();
    assert.equal(run("userSelected.has('B1')"),true);
    d.getElementById('bookSelected').click();
    assert.equal(run('stats.booked'),10);
});

test('finished walkthrough cannot restart during random rush via playback controls', () => {
    const {window, flush, run} = setup(); const d = window.document;
    d.getElementById('simulateCollision').click(); flush();
    d.getElementById('simulateRush').click();
    d.getElementById('demoSpeed').dispatchEvent(new window.Event('change'));
    assert.doesNotThrow(flush);
    assert.equal(run('simulationRunning'),false);
});

test('both strategies complete for every supported request count', () => {
    for(const mode of ['safe','unsafe']) for(const count of [5,10,25]) {
        const {window, flush, run} = setup(); const d = window.document;
        d.getElementById('syncModeSelect').value=mode;
        d.getElementById('threadCountSelect').value=String(count);
        d.getElementById('simulateCollision').click(); flush();
        assert.equal(run('simulationRunning'),false);
        assert.equal(run('stats.booked'),1);
        assert.equal(run('stats.rejected'), mode==='safe'?count-1:0);
        assert.equal(run('stats.corrupted'), mode==='safe'?0:1);
        assert.equal(d.querySelectorAll(`#requestCards [data-state="${mode==='safe'?'rejected':'conflict'}"]`).length,mode==='safe'?count-1:count);
    }
});

test('random rush accounts for thirty requests and completes in both modes', () => {
    for(const mode of ['safe','unsafe']) {
        const {window,flush,run}=setup();
        window.document.getElementById('syncModeSelect').value=mode;
        run('Math.random = () => 0');
        run('simulateFlashSaleRush()'); flush();
        assert.equal(run('simulationRunning'),false);
        assert.equal(run('stats.booked'),1);
        if(mode==='safe') assert.equal(run('stats.rejected'),29);
        else assert.equal(run('stats.corrupted'),1);
    }
});

test('sold-out hall disables new experiments and reset restores every seat', () => {
    const {window,run}=setup(); const d=window.document;
    run("for(const id of Object.keys(seatsDB)) markSeatBooked(id, 'test'); syncControls()");
    assert.equal(d.getElementById('simulateCollision').disabled,true);
    assert.equal(d.getElementById('simulateRush').disabled,true);
    d.getElementById('resetHall').click();
    assert.equal(d.querySelectorAll('.seat:disabled').length,0);
    assert.equal(d.getElementById('simulateCollision').disabled,false);
    assert.equal(run('stats.booked'),0);
});

test('two selected seats each run ten requests and retain separate results', () => {
    const {window,flush,run}=setup(); const d=window.document;
    d.getElementById('threadCountSelect').value='10';
    d.getElementById('seat-D8').click(); d.getElementById('seat-D9').click();
    d.getElementById('simulateCollision').click(); flush();
    assert.equal(run('stats.booked'),2);
    assert.equal(run('stats.rejected'),18);
    assert.equal(d.querySelectorAll('#seatBatchResults details').length,2);
    assert.equal(d.querySelectorAll('#seatBatchResults [data-state="booked"]').length,2);
    assert.equal(d.querySelectorAll('#seatBatchResults [data-state="rejected"]').length,18);
    assert.ok(d.getElementById('processTitle').textContent.includes('Seat 2 of 2: D9'));
    assert.ok(d.getElementById('resultSummary').textContent.includes('Finished all 2 seats'));
});

test('manual stepping remains paused when moving to the second selected seat', () => {
    const {window,timers,run}=setup(); const d=window.document;
    d.getElementById('seat-A1').click(); d.getElementById('seat-A2').click();
    d.getElementById('simulateCollision').click();
    for(let i=0;i<10;i++) d.getElementById('nextDemo').click();
    assert.ok(d.getElementById('processTitle').textContent.includes('A2'));
    assert.equal(timers.size,0);
    assert.equal(run('seatsDB.A2.booked'),false);
    d.getElementById('nextDemo').click(); d.getElementById('nextDemo').click();
    assert.equal(run('seatsDB.A2.booked'),true);
    d.getElementById('resetHall').click();
    assert.equal(timers.size,0);
    assert.equal(d.querySelectorAll('#seatBatchResults details').length,0);
});

test('unsafe mode explains conflicts for both selected seats', () => {
    const {window,flush,run}=setup(); const d=window.document;
    d.getElementById('syncModeSelect').value='unsafe';
    d.getElementById('seat-A1').click(); d.getElementById('seat-A2').click();
    d.getElementById('simulateCollision').click(); flush();
    assert.equal(run('stats.corrupted'),2);
    assert.equal(d.querySelectorAll('#seatBatchResults [data-state="conflict"]').length,10);
});
