package com.bms.controller;

import jakarta.servlet.ServletException;
import jakarta.servlet.http.*;
import org.h2.jdbcx.JdbcDataSource;
import org.junit.jupiter.api.*;
import javax.sql.DataSource;
import java.io.*;
import java.lang.reflect.*;
import java.security.Principal;
import java.sql.*;
import java.util.*;
import java.util.concurrent.*;
import static org.junit.jupiter.api.Assertions.*;

class BookingServletTest {
    private BookingServlet servlet;
    private JdbcDataSource db;
    private ThreadPoolExecutor workers;

    @BeforeEach void setup() throws Exception {
        db = new JdbcDataSource();
        db.setURL("jdbc:h2:mem:" + UUID.randomUUID() + ";DB_CLOSE_DELAY=-1");
        try (Connection c = db.getConnection(); Statement s = c.createStatement()) {
            s.execute("CREATE TABLE seats (seat_number VARCHAR(3) PRIMARY KEY, is_booked BOOLEAN NOT NULL DEFAULT FALSE, booked_by VARCHAR(64))");
            s.execute("INSERT INTO seats(seat_number) VALUES ('D8')");
        }
        servlet = new BookingServlet();
        workers = new ThreadPoolExecutor(8, 8, 0, TimeUnit.SECONDS, new ArrayBlockingQueue<>(50));
        field("dataSource", db);
        field("workers", workers);
    }

    @AfterEach void cleanup() throws Exception {
        servlet.destroy();
        assertTrue(workers.awaitTermination(3, TimeUnit.SECONDS));
        try (Connection c = db.getConnection(); Statement s = c.createStatement()) { s.execute("SHUTDOWN"); }
    }

    void field(String name, Object value) throws Exception {
        Field f = BookingServlet.class.getDeclaredField(name);
        f.setAccessible(true);
        f.set(servlet, value);
    }

    static class Request {
        Map<String, String[]> params = new HashMap<>(Map.of("seatId", new String[]{"D8"}, "threads", new String[]{"25"}, "mode", new String[]{"safe"}));
        Map<String, String> headers = new HashMap<>(Map.of("X-Booking-Request", "simulate", "Sec-Fetch-Site", "same-origin"));
        boolean authenticated = true, role = true, secure = true;
        long length = 32;
        String type = "application/x-www-form-urlencoded; charset=UTF-8";
        HttpServletRequest proxy() {
            return (HttpServletRequest) Proxy.newProxyInstance(getClass().getClassLoader(), new Class[]{HttpServletRequest.class}, (p, m, a) -> switch (m.getName()) {
                case "getUserPrincipal" -> authenticated ? (Principal) () -> "operator" : null;
                case "isUserInRole" -> role;
                case "isSecure" -> secure;
                case "getHeader" -> headers.get(a[0]);
                case "getContentLengthLong" -> length;
                case "getContentType" -> type;
                case "getRequestURI" -> "/ticket-simulator/api/simulateBooking";
                case "getParameterValues" -> params.get(a[0]);
                default -> throw new UnsupportedOperationException(m.getName());
            });
        }
    }

    static class Response {
        int status = 200;
        Map<String, String> headers = new HashMap<>();
        StringWriter body = new StringWriter();
        HttpServletResponse proxy() {
            return (HttpServletResponse) Proxy.newProxyInstance(getClass().getClassLoader(), new Class[]{HttpServletResponse.class}, (p, m, a) -> {
                switch (m.getName()) {
                    case "setStatus" -> status = (int) a[0];
                    case "setHeader" -> headers.put((String) a[0], (String) a[1]);
                    case "setContentType", "setCharacterEncoding" -> { }
                    case "getWriter" -> { return new PrintWriter(body); }
                    default -> throw new UnsupportedOperationException(m.getName());
                }
                return null;
            });
        }
    }

    Response call(Request req) throws Exception {
        Response res = new Response();
        servlet.doPost(req.proxy(), res.proxy());
        return res;
    }

    @Test void concurrentRequestsHaveExactlyOneWinner() throws Exception {
        ExecutorService clients = Executors.newFixedThreadPool(2);
        try {
            Future<Response> a = clients.submit(() -> call(new Request()));
            Future<Response> b = clients.submit(() -> call(new Request()));
            Response ra = a.get(10, TimeUnit.SECONDS), rb = b.get(10, TimeUnit.SECONDS);
            assertEquals(200, ra.status); assertEquals(200, rb.status);
            String logs = ra.body.toString() + rb.body;
            assertEquals(1, logs.split("SUCCESS:", -1).length - 1);
            assertEquals(49, logs.split("REJECTED:", -1).length - 1);
            try (Connection c = db.getConnection(); Statement s = c.createStatement(); ResultSet rs = s.executeQuery("SELECT COUNT(*) FROM seats WHERE is_booked = TRUE")) {
                rs.next(); assertEquals(1, rs.getInt(1));
            }
        } finally { clients.shutdownNow(); }
    }

    @Test void invalidAndDuplicateParametersCannotReachDatabase() throws Exception {
        Map<String, List<String[]>> invalid = Map.of(
                "seatId", Arrays.asList(null, new String[]{}, new String[]{"D8", "D9"}, new String[]{"D8' OR 1=1 --"}, new String[]{"A11"}, new String[]{"J17"}, new String[]{"<img src=x onerror=alert(1)>"}),
                "threads", Arrays.asList(null, new String[]{"0"}, new String[]{"-1"}, new String[]{"26"}, new String[]{"99999999999999999"}, new String[]{"NaN"}, new String[]{"5", "25"}),
                "mode", Arrays.asList(null, new String[]{"unsafe"}, new String[]{"other"}, new String[]{"safe", "unsafe"}));
        for (var entry : invalid.entrySet()) for (String[] value : entry.getValue()) {
            Request r = new Request(); r.params.put(entry.getKey(), value);
            assertEquals(400, call(r).status, entry.getKey() + Arrays.toString(value));
        }
        assertTrue(servlet.bookSeatInDB("D8", "check").startsWith("SUCCESS:"));
    }

    @Test void authHttpsAndCsrfAreRequired() throws Exception {
        Request r = new Request(); r.authenticated = false; assertEquals(403, call(r).status);
        r = new Request(); r.role = false; assertEquals(403, call(r).status);
        r = new Request(); r.secure = false; assertEquals(403, call(r).status);
        r = new Request(); r.headers.clear(); assertEquals(403, call(r).status);
        r = new Request(); r.headers.put("Sec-Fetch-Site", "cross-site"); assertEquals(403, call(r).status);
        assertTrue(servlet.bookSeatInDB("D8", "check").startsWith("SUCCESS:"));
    }

    @Test void bodyLimitsAndContentTypeAreEnforced() throws Exception {
        Request r = new Request(); r.length = 1025; assertEquals(413, call(r).status);
        r = new Request(); r.length = -1; assertEquals(413, call(r).status);
        r = new Request(); r.type = "application/json"; assertEquals(415, call(r).status);
        r = new Request(); r.type = null; assertEquals(415, call(r).status);
    }

    @Test void overloadIsRejectedWithoutCreatingMoreWorkers() throws Exception {
        Field f = BookingServlet.class.getDeclaredField("requests"); f.setAccessible(true);
        Semaphore permits = (Semaphore) f.get(servlet);
        permits.acquire(2);
        try {
            Response res = call(new Request());
            assertEquals(429, res.status); assertEquals("1", res.headers.get("Retry-After"));
            assertEquals(0, workers.getPoolSize());
        } finally { permits.release(2); }
    }

    @Test void shutdownRejectsWorkAndErrorsAreNotCached() throws Exception {
        servlet.destroy();
        Response r = call(new Request());
        assertEquals(503, r.status);
        assertEquals("no-store", r.headers.get("Cache-Control"));
        assertEquals("nosniff", r.headers.get("X-Content-Type-Options"));
    }

    @Test void databaseErrorsDoNotDiscloseSecrets() throws Exception {
        DataSource broken = (DataSource) Proxy.newProxyInstance(getClass().getClassLoader(), new Class[]{DataSource.class}, (p, m, a) -> { throw new SQLException("secret-password jdbc:internal-host stack trace"); });
        field("dataSource", broken);
        String log = servlet.bookSeatInDB("D8", "user");
        assertTrue(log.startsWith("ERROR:"));
        assertFalse(log.contains("secret-password")); assertFalse(log.contains("internal-host"));
    }

    @Test void missingDatasourceFailsClosedAtStartup() {
        assertThrows(ServletException.class, () -> new BookingServlet().init());
    }

    @Test void alreadyBookedAndUnknownSeatsCannotBeOverwritten() {
        assertTrue(servlet.bookSeatInDB("D8", "original-owner").startsWith("SUCCESS:"));
        assertTrue(servlet.bookSeatInDB("D8", "second-owner").startsWith("REJECTED:"));
        assertTrue(servlet.bookSeatInDB("D9", "unknown-seat").startsWith("REJECTED:"));
    }

    @Test void securityHeadersApplyToTheEntireWebApplication() throws Exception {
        Response response = new Response();
        boolean[] continued = {false};
        new SecurityHeadersFilter().doFilter(new Request().proxy(), response.proxy(), (req, resp) -> continued[0] = true);
        assertTrue(continued[0]);
        assertTrue(response.headers.get("Content-Security-Policy").contains("frame-ancestors 'none'"));
        assertTrue(response.headers.get("Content-Security-Policy").contains("script-src 'self'"));
        assertEquals("DENY", response.headers.get("X-Frame-Options"));
        assertEquals("no-store", response.headers.get("Cache-Control"));
        assertEquals("max-age=31536000", response.headers.get("Strict-Transport-Security"));
    }

    @Test void slowDatabaseTimesOutWithoutClaimingSuccess() throws Exception {
        DataSource slow = (DataSource) Proxy.newProxyInstance(getClass().getClassLoader(), new Class[]{DataSource.class}, (p, m, a) -> {
            try { Thread.sleep(20000); }
            catch (InterruptedException e) { Thread.currentThread().interrupt(); throw new SQLException("interrupted"); }
            throw new SQLException("unavailable");
        });
        field("dataSource", slow);
        long started = System.nanoTime();
        Response response = call(new Request());
        assertTrue(TimeUnit.NANOSECONDS.toSeconds(System.nanoTime() - started) < 10);
        assertTrue(response.body.toString().contains("TIMEOUT:"));
        assertFalse(response.body.toString().contains("SUCCESS:"));
    }

    @Test void jsonEscapesControlCharactersQuotesAndBackslashes() {
        assertEquals("\"quote\\\" slash\\\\ line\\u000a tab\\u0009\\u0000\"", BookingServlet.json("quote\" slash\\ line\n tab\t\0"));
    }
}
