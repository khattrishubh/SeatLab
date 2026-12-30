
        // Theater Configuration
        const rowsConfig = [
            { row: 'A', tier: 'tier-recliner', price: 550, count: 10, isRecliner: true },
            { row: 'B', tier: 'tier-recliner', price: 550, count: 10, isRecliner: true },
            { row: 'C', tier: 'tier-executive', price: 320, count: 16 },
            { row: 'D', tier: 'tier-executive', price: 320, count: 16 },
            { row: 'E', tier: 'tier-executive', price: 320, count: 16 },
            { row: 'F', tier: 'tier-executive', price: 320, count: 16 },
            { row: 'G', tier: 'tier-normal', price: 180, count: 16 },
            { row: 'H', tier: 'tier-normal', price: 180, count: 16 },
            { row: 'I', tier: 'tier-normal', price: 180, count: 16 },
            { row: 'J', tier: 'tier-normal', price: 180, count: 16 }
        ];

        // Track and bound pending work; reset cancels every callback from the old hall.
        const pendingTimers = new Set();
        let simulationRunning = false;
        function schedule(callback, delay) {
            if (pendingTimers.size >= 256) return;
            const timer = setTimeout(() => {
                pendingTimers.delete(timer);
                callback();
            }, delay);
            pendingTimers.add(timer);
            return timer;
        }

        let seatsDB = {};
        let userSelected = new Set();
        let stats = { booked: 0, rejected: 0, corrupted: 0 };

        function buildTheater() {
            document.getElementById('tier-recliner').replaceChildren();
            document.getElementById('tier-executive').replaceChildren();
            document.getElementById('tier-normal').replaceChildren();
            const selectDropdown = document.getElementById('targetSeatSelect');
            selectDropdown.replaceChildren();
            seatsDB = {};
            userSelected.clear();
            updateBookingBar();

            rowsConfig.forEach(cfg => {
                const container = document.getElementById(cfg.tier);
                const rowEl = document.createElement('div');
                rowEl.className = 'flex items-center justify-between gap-4';

                // Row Label (A, B, C...)
                const label = document.createElement('div');
                label.className = 'w-6 text-xs font-bold text-slate-500 text-center';
                label.innerText = cfg.row;
                rowEl.appendChild(label);

                // Seats Wrapper
                const seatsWrap = document.createElement('div');
                seatsWrap.className = 'flex items-center justify-center gap-1.5 flex-1';

                for (let i = 1; i <= cfg.count; i++) {
                    const seatId = `${cfg.row}${i}`;
                    seatsDB[seatId] = { id: seatId, price: cfg.price, booked: false, owner: null, corrupted: false };

                    // Add Walking Aisles (After seat 4 and seat 12 for 16-seat rows; after 2 and 8 for recliners)
                    if ((cfg.isRecliner && (i === 3 || i === 9)) || (!cfg.isRecliner && (i === 5 || i === 13))) {
                        const aisle = document.createElement('div');
                        aisle.className = 'w-8';
                        seatsWrap.appendChild(aisle);
                    }

                    const seatBtn = document.createElement('button');
                    seatBtn.type = 'button';
                    seatBtn.setAttribute('aria-pressed', 'false');
                    seatBtn.setAttribute('aria-label', `Seat ${seatId}`);
                    seatBtn.id = `seat-${seatId}`;
                    seatBtn.title = `Seat ${seatId} - ₹${cfg.price}`;
                    seatBtn.className = `seat available ${cfg.isRecliner ? 'w-11 h-9 rounded-lg border-2 border-amber-500/60 text-amber-300' : 'w-8 h-8 rounded-t-lg rounded-b-sm border border-emerald-500/60 text-emerald-400'} flex items-center justify-center text-[11px] font-semibold cursor-pointer bg-slate-900`;
                    seatBtn.innerText = i;
                    seatBtn.onclick = () => toggleManualSeat(seatId);

                    seatsWrap.appendChild(seatBtn);

                    // Populate Dropdown
                    const opt = document.createElement('option');
                    opt.value = seatId;
                    opt.innerText = `${seatId} (₹${cfg.price})`;
                    selectDropdown.appendChild(opt);
                }

                rowEl.appendChild(seatsWrap);
                container.appendChild(rowEl);
            });

            // Default target seat to a popular center seat
            selectDropdown.value = 'D8';
            syncControls();
        }

        // Manual User Click Selection (Like BookMyShow)
        function toggleManualSeat(seatId) {
            const s = seatsDB[seatId];
            if (!s || s.booked) return;

            const el = document.getElementById(`seat-${seatId}`);
            if (userSelected.has(seatId)) {
                userSelected.delete(seatId);
                el.classList.remove('selected');
            } else {
                if (userSelected.size >= 10) {
                    showResult('You can select up to 10 seats. Clear a selected seat to choose another.');
                    return;
                }
                userSelected.add(seatId);
                el.classList.add('selected');
            }
            el.setAttribute('aria-pressed', String(userSelected.has(seatId)));
            updateBookingBar();
        }

        function updateBookingBar() {
            const bar = document.getElementById('bookingBar');
            bar.classList.remove('hidden');
            document.getElementById('bookSelected').disabled = userSelected.size === 0 || (simulationRunning && seatBatch?.seats.length > 1);
            document.getElementById('clearSelection').disabled = userSelected.size === 0;
            const arr = Array.from(userSelected);
            const total = arr.reduce((sum, id) => sum + seatsDB[id].price, 0);
            document.getElementById('selectedCount').innerText = arr.length;
            document.getElementById('selectedList').innerText = arr.join(', ') || 'Choose seats above';
            document.getElementById('totalPrice').innerText = `₹${total}`;
            if (!simulationRunning) document.getElementById('selectionHelp').textContent = arr.length
                ? `Experiment will test ${arr.length} selected seat${arr.length === 1 ? '' : 's'}: ${arr.join(', ')}. The request count applies to EACH seat.`
                : 'No map seats selected. The experiment will use the dropdown target below.';
        }

        function bookSelectedSeats() {
            if (simulationRunning && seatBatch?.seats.length > 1) {
                showResult('A selected-seat experiment is running. Finish it or reset before reserving seats manually.');
                return;
            }
            const arr = Array.from(userSelected);
            if (!arr.length) return;
            arr.forEach(seatId => {
                if (markSeatBooked(seatId, 'Manual_User')) logConsole(`✅ Manual reservation: seat ${seatId} booked.`, 'text-emerald-400');
            });
            userSelected.clear();
            updateBookingBar();
            showResult(`Reserved ${arr.length} seat${arr.length === 1 ? '' : 's'}: ${arr.join(', ')}. No payment was taken.`);
            syncControls();
        }

        function markSeatBooked(seatId, user, isCorrupted = false) {
            const s = seatsDB[seatId];
            if (!s || (s.booked && !isCorrupted)) return false;
            s.booked = true;
            userSelected.delete(seatId);
            updateBookingBar();
            s.owner = user;
            const el = document.getElementById(`seat-${seatId}`);
            el.classList.remove('available', 'selected', 'contention', 'target-seat');
            el.disabled = true;
            el.setAttribute('aria-pressed', 'false');
            el.setAttribute('aria-label', `Seat ${seatId}, ${isCorrupted ? 'conflicted' : 'booked'}`);

            if (isCorrupted) {
                if (!s.corrupted) stats.corrupted++;
                s.corrupted = true;
                el.classList.add('corrupted');
                el.title = `OVERBOOKED! Multiple threads bought ${seatId}`;

            } else {
                el.classList.add('booked');
                el.title = `Seat ${seatId} - Sold to ${user}`;
                stats.booked++;
            }
            updateMetrics();
            return true;
        }

        // Slow, deterministic teaching model. All state changes occur in the visible steps.
        let seatBatch = null;
        let walkthrough = null;
        let walkthroughTimer = null;
        function cancelWalkthroughTimer() {
            if (walkthroughTimer !== null) {
                clearTimeout(walkthroughTimer);
                pendingTimers.delete(walkthroughTimer);
                walkthroughTimer = null;
            }
        }
        function demoText(id, text) { document.getElementById(id).textContent = text; }
        function setRequest(index, state, description) {
            const card = document.getElementById(`request-${index}`);
            card.dataset.state = state;
            card.querySelector('span').textContent = description;
        }
        function queueDemoStep() {
            if (!walkthrough || walkthrough.paused || !simulationRunning) return;
            walkthroughTimer = schedule(() => {
                walkthroughTimer = null;
                advanceDemo();
            }, Number(document.getElementById('demoSpeed').value));
        }
        function advanceDemo() {
            if (!walkthrough || !simulationRunning) return;
            cancelWalkthroughTimer();
            const demo = walkthrough;
            demo.events[demo.position++]();
            demoText('demoProgress', `Step ${demo.position} of ${demo.events.length}`);
            if (demo.position === demo.events.length) {
                simulationRunning = false;
                document.getElementById('pauseDemo').disabled = true;
                document.getElementById('nextDemo').disabled = true;
                demoText('pauseDemo', 'Finished');
                syncControls();
                const message = demo.mode === 'safe'
                    ? `${demo.seat}: ${demo.winners} request booked the seat; ${demo.count - demo.winners} were rejected. Locking prevented a double booking.`
                    : `${demo.seat}: ${demo.count} requests claimed one seat. This is a race condition, not ${demo.count} available seats.`;
                showResult(message);
                demoText('demoStep', message);
                demoText('demoLock', demo.mode === 'safe' ? 'Lock: released' : 'Lock: not used');
                demoText('demoLesson', demo.mode === 'safe' ? 'The waiting requests did get a turn. Each checked the updated record, saw booked = true, and was rejected.' : 'All requests used an old “available” value. Checking and updating separately allowed multiple claims. Reset and try safe mode to compare.');
                const result = document.createElement('details');
                const title = document.createElement('summary');
                title.textContent = message;
                const snapshot = document.getElementById('requestCards').cloneNode(true);
                snapshot.removeAttribute('id');
                snapshot.querySelectorAll('[id]').forEach(el => el.removeAttribute('id'));
                result.append(title, snapshot);
                document.getElementById('seatBatchResults').appendChild(result);
                walkthrough = null;
                if (seatBatch && ++seatBatch.index < seatBatch.seats.length) {
                    startSeatDemo(seatBatch.seats[seatBatch.index], seatBatch.count, seatBatch.mode, demo.paused);
                } else {
                    if (seatBatch?.seats.length > 1) {
                        showResult(`Finished all ${seatBatch.seats.length} seats: ${seatBatch.seats.join(', ')}. Each seat received ${seatBatch.count} requests. Expand the seat results to review every request.`);
                    }
                    updateBookingBar();
                }
                return;
            }
            queueDemoStep();
        }
        function simulateSingleSeatCollision() {
            if (simulationRunning) return;
            const count = Number(document.getElementById('threadCountSelect').value);
            const mode = document.getElementById('syncModeSelect').value;
            if (![5, 10, 25].includes(count) || !['safe', 'unsafe'].includes(mode)) return;
            const selected = [...userSelected];
            const seats = selected.length ? selected : [document.getElementById('targetSeatSelect').value];
            if (seats.some(seat => !Object.hasOwn(seatsDB, seat) || seatsDB[seat].booked)) {
                showResult('Choose available seats or reset the experiment.'); return;
            }
            seatBatch = { seats, index: 0, count, mode };
            document.getElementById('seatBatchResults').replaceChildren();
            startSeatDemo(seats[0], count, mode, false);
        }
        function startSeatDemo(seat, count, mode, paused) {
            document.getElementById('targetSeatSelect').value = seat;
            simulationRunning = true;
            walkthrough = { seat, count, mode, position: 0, events: [], paused, winners: 0 };
            const demo = walkthrough;
            syncControls();
            const cards = document.getElementById('requestCards');
            cards.replaceChildren();
            for (let i = 1; i <= count; i++) {
                const card = document.createElement('div');
                card.className = 'request-card'; card.id = `request-${i}`; card.dataset.state = 'waiting';
                const label = document.createElement('strong'); label.textContent = `Request ${i}`;
                const state = document.createElement('span'); state.textContent = '○ Waiting to start';
                card.append(label, state); cards.appendChild(card);
            }
            demoText('processTitle', `Seat ${seatBatch.index + 1} of ${seatBatch.seats.length}: ${seat} · ${count} requests`);
            demoText('batchProgress', `Testing ${seatBatch.seats.join(', ')} in order. Current seat: ${seat}. Results are saved below for each seat.`);
            updateBookingBar();
            demoText('demoMode', mode === 'safe' ? 'SAFE · With locking' : 'UNSAFE · Without locking');
            demoText('demoSeat', seat); demoText('demoAvailability', 'Available · booked = false');
            demoText('demoOwner', 'Owner: none'); demoText('demoLock', mode === 'safe' ? 'Lock: free' : 'Lock: not used');
            demoText('demoProgress', `Step 0 of ${mode === 'safe' ? count * 2 : count + 1}`);
            demoText('demoStep', `${count} requests arrive for seat ${seat}. Press Pause to discuss a step, or Next step to advance manually.`);
            demoText('demoCode', mode === 'safe' ? 'lock → check → update if available → unlock' : 'read available → delay → update without rechecking');
            demoText('demoLesson', mode === 'safe' ? 'Only one request can check and change the seat at a time. The others wait.' : 'No lock protects the read and update. Watch every request read the same available seat.');
            document.getElementById('pauseDemo').disabled = false;
            document.getElementById('nextDemo').disabled = false;
            demoText('pauseDemo', paused ? 'Resume' : 'Pause');
            document.getElementById(`seat-${seat}`).classList.add('contention');
            if (mode === 'safe') {
                for (let i = 1; i <= count; i++) {
                    demo.events.push(() => {
                        setRequest(i, 'checking', '◉ Holds lock · Checking');
                        for (let j = i + 1; j <= count; j++) setRequest(j, 'waiting', '○ Blocked · Waiting for lock');
                        demoText('demoLock', `Lock held by Request ${i}`);
                        demoText('demoStep', `Request ${i} acquires the lock and checks seat ${seat}. ${count - i} other requests are waiting for their turn.`);
                        demoText('demoCode', `booked == ${seatsDB[seat].booked} → ${seatsDB[seat].booked ? 'reject this request' : 'reserve this seat'}`);
                    });
                    demo.events.push(() => {
                        const success = markSeatBooked(seat, `Request_${i}`);
                        if (success) demo.winners++;
                        else { stats.rejected++; updateMetrics(); }
                        setRequest(i, success ? 'booked' : 'rejected', success ? '✓ Booked successfully' : '× Rejected · Already booked');
                        demoText('demoAvailability', 'Booked · booked = true');
                        demoText('demoOwner', `Owner: ${seatsDB[seat].owner}`);
                        demoText('demoLock', 'Lock released · Next request may enter');
                        const message = success ? `Request ${i} changes booked from false to true and releases the lock. The seat now has an owner.` : `Request ${i} sees booked = true. It is rejected without changing the owner, then releases the lock.`;
                        demoText('demoStep', message); logConsole(message);
                    });
                }
            } else {
                demo.events.push(() => {
                    for (let i = 1; i <= count; i++) setRequest(i, 'checking', '◉ Read available = true');
                    demoText('demoStep', `All ${count} requests read “available” before anyone writes a booking. Each now holds an outdated copy of the seat state.`);
                    demoText('demoCode', `${count} local copies: available = true`);
                });
                for (let i = 1; i <= count; i++) demo.events.push(() => {
                    // The first write is a normal booking; subsequent claims cause the conflict.
                    if (!seatsDB[seat].booked) markSeatBooked(seat, `Request_${i}`);
                    else markSeatBooked(seat, `Request_${i}`, true);
                    setRequest(i, i === 1 ? 'booked' : 'conflict', i === 1 ? '✓ First booking claim' : '! Duplicate booking claim');
                    if (i > 1) for (let j = 1; j <= i; j++) setRequest(j, 'conflict', '! Multiple claims on one seat');
                    demoText('demoAvailability', i === 1 ? 'Booked · booked = true' : `CONFLICT · ${i} claims on one seat`);
                    demoText('demoOwner', `Last writer: Request ${i}`);
                    const message = `Request ${i} writes a booking using its old “available” value. ${i === 1 ? 'The first claim succeeds.' : 'It does not recheck the seat, so it creates a duplicate claim.'}`;
                    demoText('demoStep', message); demoText('demoCode', 'UPDATE seat using stale availability — no lock / no condition'); logConsole(message);
                });
            }
            document.getElementById('processDemo').scrollIntoView({ behavior: 'smooth', block: 'start' });
            queueDemoStep();
        }

        // MULTITHREADING SIMULATION 2: 30 Concurrent Bots Attacking Random Seats Across the Hall
        function simulateFlashSaleRush() {
            if (simulationRunning) return;
            const mode = document.getElementById('syncModeSelect').value;
            const allIds = Object.keys(seatsDB).filter(id => !seatsDB[id].booked);
            if (allIds.length === 0 || !['safe', 'unsafe'].includes(mode)) return;
            simulationRunning = true;
            syncControls();
            schedule(() => { simulationRunning = false; syncControls(); showResult('Rush complete. Review the booking, rejection, and conflict totals below.'); }, 30 * 60 + 300);

            logConsole(`🔥 FLASH SALE RUSH: 30 concurrent threads firing across auditorium...`, 'text-amber-400 font-bold');

            for (let i = 1; i <= 30; i++) {
                schedule(() => {
                    // Pick random seat (high chance of collision by picking from small subset)
                    const randomSeat = allIds[Math.floor(Math.random() * Math.min(12, allIds.length))];
                    const el = document.getElementById(`seat-${randomSeat}`);
                    
                    if (!seatsDB[randomSeat].booked) {
                        el.classList.add('contention');
                        schedule(() => {
                            if (!seatsDB[randomSeat].booked) {
                                markSeatBooked(randomSeat, `Bot_${i}`);
                                logConsole(`✅ [pool-2-thread-${i}] Booked ${randomSeat}`, 'text-emerald-400');
                            } else if (mode === 'unsafe') {
                                markSeatBooked(randomSeat, `Bot_${i}`, true);
                                logConsole(`💥 [pool-2-thread-${i}] Overbooked ${randomSeat} (Race Condition!)`, 'text-purple-400 font-bold');
                            } else {
                                stats.rejected++;
                                updateMetrics();
                                logConsole(`❌ [pool-2-thread-${i}] Rejected on ${randomSeat} (Already Locked)`, 'text-rose-400');
                            }
                        }, 250);
                    } else {
                        stats.rejected++;
                        updateMetrics();
                        logConsole(`❌ [pool-2-thread-${i}] Rejected on ${randomSeat}`, 'text-rose-400');
                    }
                }, i * 60);
            }
        }

        function updateMetrics() {
            document.getElementById('metricBooked').innerText = stats.booked;
            document.getElementById('metricRejected').innerText = stats.rejected;
            document.getElementById('metricCorrupted').innerText = stats.corrupted;
        }

        function logConsole(msg, cls = 'text-slate-300') {
            const box = document.getElementById('consoleBox');
            const time = new Date().toLocaleTimeString('en-US', { hour12: false, fractionalSecondDigits: 2 });
            const line = document.createElement('div');
            line.className = cls;
            const timestamp = document.createElement('span');
            timestamp.className = 'text-slate-600';
            timestamp.textContent = `[${time}]`;
            line.append(timestamp, document.createTextNode(` ${msg}`));
            box.appendChild(line);
            while (box.childElementCount > 500) box.firstElementChild.remove();
            box.scrollTop = box.scrollHeight;
        }

        function clearLogs() {
            document.getElementById('consoleBox').replaceChildren();
        }

        function resetTheater() {
            seatBatch = null;
            document.getElementById('seatBatchResults').replaceChildren();
            demoText('batchProgress', 'Select seats on the map to test each one, or leave the map unselected to use the dropdown target.');
            cancelWalkthroughTimer();
            walkthrough = null;
            document.getElementById('requestCards').replaceChildren();
            document.getElementById('pauseDemo').disabled = true;
            document.getElementById('nextDemo').disabled = true;
            demoText('pauseDemo', 'Pause');
            demoText('demoStep', 'Reset complete. Start a new experiment.');
            demoText('demoProgress', 'No experiment running');
            demoText('demoAvailability', 'Available');
            demoText('demoLock', 'Lock: free');
            demoText('demoOwner', 'Owner: none');
            demoText('demoSeat', 'D8');
            demoText('processTitle', 'Watch requests compete for one seat');
            demoText('demoMode', 'Ready to demonstrate');
            demoText('demoCode', 'check seat → book or reject');
            demoText('demoLesson', 'Waiting is temporary. Rejected means the request checked the seat and found it already booked.');
            for (const timer of pendingTimers) clearTimeout(timer);
            pendingTimers.clear();
            simulationRunning = false;
            stats = { booked: 0, rejected: 0, corrupted: 0 };
            updateMetrics();
            buildTheater();
            clearLogs();
            showResult('Experiment reset. All 148 seats are available.');
            syncControls();
        }

        document.getElementById('resetHall').addEventListener('click', resetTheater);
        document.getElementById('bookSelected').addEventListener('click', bookSelectedSeats);
        document.getElementById('simulateCollision').addEventListener('click', simulateSingleSeatCollision);
        document.getElementById('simulateRush').addEventListener('click', simulateFlashSaleRush);
        document.getElementById('clearLogs').addEventListener('click', clearLogs);
        buildTheater();

        document.getElementById('syncModeSelect').addEventListener('change', (event) => {
            document.querySelector('#strategyExplanation p').textContent = event.target.value === 'safe'
                ? 'With locking, the first request books the seat. Every other request is rejected.'
                : 'Without locking, requests can read the same available seat and each claim it. This deliberately demonstrates a race condition.';
        });

        function showResult(message) {
            document.getElementById('resultSummary').textContent = message;
            document.getElementById('actionStatus').textContent = message;
        }
        function syncControls() {
            const target = document.getElementById('targetSeatSelect');
            for (const option of target.options) {
                const booked = seatsDB[option.value]?.booked;
                option.disabled = Boolean(booked);
                option.textContent = `${option.value}${booked ? ' · Booked' : ' · Available'}`;
            }
            if (seatsDB[target.value]?.booked) {
                target.value = Object.keys(seatsDB).find(id => !seatsDB[id].booked) || '';
            }
            const available = Object.values(seatsDB).some(seat => !seat.booked);
            for (const id of ['simulateCollision', 'simulateRush', 'targetSeatSelect', 'threadCountSelect', 'syncModeSelect']) {
                document.getElementById(id).disabled = simulationRunning || !available;
            }
            document.getElementById('simulateCollision').textContent = simulationRunning ? 'Running experiment…' : 'Watch requests compete →';
            document.querySelector('.experiment').setAttribute('aria-busy', String(simulationRunning));
            document.querySelectorAll('.target-seat').forEach(el => el.classList.remove('target-seat'));
            if (target.value) document.getElementById(`seat-${target.value}`).classList.add('target-seat');
            if (simulationRunning) document.getElementById('actionStatus').textContent = 'Requests are competing. Results will appear in a moment. You can reset to cancel.';
            else if (!available) document.getElementById('actionStatus').textContent = 'All seats are booked. Reset the experiment to try again.';
        }
        document.getElementById('clearSelection').addEventListener('click', () => {
            for (const id of [...userSelected]) toggleManualSeat(id);
        });
        for (const id of ['targetSeatSelect', 'threadCountSelect']) {
            document.getElementById(id).addEventListener('change', () => {
                syncControls();
                document.getElementById('actionStatus').textContent = `Ready. Test ${document.getElementById('threadCountSelect').value} requests competing for seat ${document.getElementById('targetSeatSelect').value}.`;
            });
        }

        document.getElementById('pauseDemo').addEventListener('click', () => {
            if (!walkthrough || !simulationRunning) return;
            walkthrough.paused = !walkthrough.paused;
            cancelWalkthroughTimer();
            demoText('pauseDemo', walkthrough.paused ? 'Resume' : 'Pause');
            if (!walkthrough.paused) queueDemoStep();
        });
        document.getElementById('nextDemo').addEventListener('click', () => {
            if (!walkthrough || !simulationRunning) return;
            walkthrough.paused = true;
            demoText('pauseDemo', 'Resume');
            advanceDemo();
        });
        document.getElementById('demoSpeed').addEventListener('change', () => {
            cancelWalkthroughTimer(); queueDemoStep();
        });
