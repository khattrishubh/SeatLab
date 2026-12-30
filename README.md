# SeatLab — Ticket concurrency simulator

The original loose Java servlet is now `src/main/java/com/bms/controller/BookingServlet.java`, in a buildable Java 17 Maven WAR project. The UI is `src/main/webapp/index.html`; opening the original HTML filename forwards there. All styles and scripts are local.

The browser UI is an educational, in-memory simulation. It does not make payments, call the API, or persist bookings. Its unsafe mode illustrates overbooking locally. The database API only accepts safe mode.

## Open the shared project

Extract `SeatLab-project.zip` completely before opening files. Open `index.html` in the extracted project folder to launch the browser demo. No installation is needed for this view; all website assets are included locally.

If your browser blocks scripts when opening local files, run this command from the extracted folder (Python 3 required):

```sh
python3 -m http.server 8080 --bind 127.0.0.1 --directory src/main/webapp
```

Then open http://localhost:8080. Use `python` or `py -3` instead of `python3` if that is your system's Python 3 command. Stop the server with Ctrl+C. If port 8080 is in use, choose 8081 and open that port instead.

## Classroom demonstration

1. Click **Reset experiment** to start with an empty hall.
2. Select two available seats on the map, for example D8 and D9. Dark green means selected; they are not booked yet.
3. Choose **10 competing requests per seat** and **With locking · Safe**.
4. Click **Watch requests compete** while those seats are still selected. The app demonstrates D8 first, then D9, with ten requests competing independently for each seat.
5. Use **Pause**, **Resume**, **Next step**, and **Step duration** to explain who is waiting, who holds the lock, and why requests are rejected. Manual stepping stays paused at the next seat.
6. At the end, safe mode shows two bookings and eighteen rejections. Expand each entry under **Completed seat results** to review its request cards.
7. Reset, select the same seats, and choose **Without locking · Race demo**. Watch requests read the same old availability value and make duplicate claims on each seat.

The dropdown target is a fallback when no seats are selected on the map. The request count applies to **each** selected seat. Multi-seat experiments run sequentially for teaching; they are not an all-or-nothing group transaction.

**Reserve selected** directly reserves up to ten selected seats without a concurrency animation. To demonstrate competing requests, use **Watch requests compete** before reserving those seats. Both actions update the same browser-local seat map. The random rush is a separate, faster 30-request simulation across available seats; it does not use the selected-seat walkthrough.

The UI is a JavaScript teaching simulation, not a live visualization of JVM threads. Its lock walkthrough illustrates serialized access. The Java servlet separately uses a conditional atomic database update and accepts one seat per API request. The UI does not call that API. Reloading the page or resetting clears the browser's bookings.

## Included files

- `index.html`: convenient entry point to the website.
- `src/main/webapp/`: complete website, local CSS/JavaScript, and servlet deployment descriptor.
- `src/main/java/`: Java booking servlet and security filter.
- `src/test/java/` and `scripts/frontend.test.cjs`: backend and frontend regression tests.
- `schema.sql`: table definition and all 148 initial seats for a new demo database.
- `pom.xml`, `package.json`, `package-lock.json`: build and dependency configuration.
- `release/ticket-simulator-1.0.0.war` (inside the shared ZIP): built Java web application. It requires the container/database configuration below; it is not a standalone executable.

## Build and verify

Requirements: JDK 17+, Maven 3.9+, Node 22.22.2+, 24.15.0+, or 26+, npm.

```sh
npm ci --ignore-scripts
npm test
npm run build:css
npm audit
mvn clean verify
mvn dependency:list -DoutputFile=target/dependencies.txt
python3 scripts/audit_maven.py
```

The WAR is `target/ticket-simulator-1.0.0.war`. Compiled CSS is checked in, so Maven packaging does not require Node. Regenerate CSS after editing classes. To preview the static demo, serve `src/main/webapp` with a local static HTTP server or open its index file. Servlet security headers require deployment in a servlet container; the static document also contains a restrictive CSP meta tag.

## Database API deployment

Deploy on a maintained Jakarta Servlet 6 compatible container with HTTPS. Configure these resources outside the WAR:

1. Bind a pooled `javax.sql.DataSource` to `java:comp/env/jdbc/TicketDB`. Install a maintained MySQL JDBC driver at the container level. Supply credentials through your server's secret configuration, never source code. The servlet fails startup when the datasource is absent.
2. Use a dedicated database account with only `UPDATE` on `seats` and `SELECT` on columns needed by the update predicate. Do not use a database administrator account. If the original embedded credentials were used, rotate them and revoke that application's administrator access.
3. Set finite pool acquisition, JDBC connect, socket/read, and database lock timeouts. Suggested upper bounds: pool wait 1 second, connect 2 seconds, socket/read 3 seconds, lock wait 2 seconds. Limit pool size to 8. Names and units differ by pool/driver. SQL statements have a 2 second query timeout; the request waits up to 5 seconds. Cancellation is best effort, so timeouts explicitly report an unknown booking outcome. Check database state before retrying.
4. Create the table using `schema.sql` on a new demo database. For an existing table, first resolve duplicate seat numbers and null booking flags, then enforce `PRIMARY KEY (seat_number)` and `is_booked NOT NULL`. Use an admin/migration account for this; do not grant schema changes to the application account. Use a transactional storage engine, such as InnoDB.
5. Configure the container's `TicketSimulator` authentication realm and assign approved operators the `booking-simulator` role. No users or passwords ship with this project. BASIC authentication is restricted to HTTPS by the servlet security constraint and an explicit server-side check. Configure trusted TLS proxy handling if TLS terminates upstream.
6. Keep CORS disabled for this API. Requests must include `X-Booking-Request: simulate`; cross-origin browsers cannot send that header without a preflight, which this app does not authorize. Requests marked `Sec-Fetch-Site: cross-site` are rejected too. Protect server logs, configure generic container error pages, and set connector body/header/read limits and an appropriate operator rate limit.

Authorized same-origin clients can POST form data:

```javascript
const response = await fetch('api/simulateBooking', {
  method: 'POST',
  credentials: 'same-origin',
  headers: {
    'Content-Type': 'application/x-www-form-urlencoded',
    'X-Booking-Request': 'simulate'
  },
  body: new URLSearchParams({ seatId: 'D8', threads: '5', mode: 'safe' })
});
const result = await response.json();
```

Seats A/B allow 1–10; C–J allow 1–16. Thread counts must be 1–25. Duplicate or missing parameters, other modes, unsupported content types, and unknown/chunked or oversized request bodies are rejected. At most two requests run at once, with eight workers and a queue of fifty tasks per servlet instance. SQL uses bound parameters and a single conditional update, so only one contender can win even across application servers. `booked_by` records a synthetic thread label because this is an operator simulator, not a customer checkout endpoint.

## Security changes and verification limits

Removed embedded database credentials, unsafe database booking, per-request thread pools, manual JSON assembly with unescaped input, raw database errors in responses, dynamic HTML log rendering, and the unpinned remote Tailwind runtime. Added authorization, HTTPS enforcement, cross-site request protection, bounded inputs/work/logs, JDBC resource cleanup, secure cookie settings, security headers, strict CSP, and cancellation of pending demo timers on reset.

Regression tests cover concurrent single-winner booking, invalid/duplicate parameters, authorization, HTTPS, cross-site requests, body limits, overload, shutdown, slow database cancellation, safe error responses, JSON escaping, headers, DOM injection, bounded logs/timers, and reset/manual booking races. Database tests use H2; deployment against your MySQL server, authentication realm, TLS configuration, and container-installed driver still needs integration verification.

`npm audit` checks the locked frontend development dependency graph. `scripts/audit_maven.py` checks resolved project dependencies, including provided/test scope, against OSV. These are point-in-time checks, not a guarantee against unknown vulnerabilities. Maven plugins, the JDK, servlet container, JDBC driver, proxy, and database installation need separate maintenance and auditing.

## Prepare a fresh shareable ZIP

After changing the website, run `npm run build:css`, `npm test`, and `mvn clean verify`, then `python3 scripts/package_project.py`. The ZIP contains source, tests, local website assets, and the rebuilt WAR. Installed dependencies, local caches, and temporary logs are omitted.
