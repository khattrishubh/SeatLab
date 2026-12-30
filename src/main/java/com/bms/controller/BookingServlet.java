package com.bms.controller;

import java.io.IOException;
import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.*;
import java.util.logging.Level;
import java.util.logging.Logger;
import javax.naming.InitialContext;
import javax.naming.NamingException;
import javax.sql.DataSource;
import jakarta.servlet.ServletException;
import jakarta.servlet.annotation.HttpConstraint;
import jakarta.servlet.annotation.ServletSecurity;
import jakarta.servlet.annotation.WebServlet;
import jakarta.servlet.http.HttpServlet;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;

@WebServlet(value = "/api/simulateBooking", loadOnStartup = 1)
@ServletSecurity(@HttpConstraint(rolesAllowed = "booking-simulator",
        transportGuarantee = ServletSecurity.TransportGuarantee.CONFIDENTIAL))
public class BookingServlet extends HttpServlet {
    private static final Logger LOG = Logger.getLogger(BookingServlet.class.getName());
    private final Semaphore requests = new Semaphore(2);
    private DataSource dataSource;
    private ThreadPoolExecutor workers;

    @Override
    public void init() throws ServletException {
        try {
            dataSource = (DataSource) new InitialContext().lookup("java:comp/env/jdbc/TicketDB");
        } catch (NamingException | ClassCastException e) {
            throw new ServletException("Required TicketDB datasource is not configured", e);
        }
        workers = new ThreadPoolExecutor(8, 8, 0, TimeUnit.SECONDS,
                new ArrayBlockingQueue<>(50), new ThreadPoolExecutor.AbortPolicy());
    }

    @Override
    public void destroy() {
        if (workers != null) workers.shutdownNow();
    }

    @Override
    protected void doPost(HttpServletRequest req, HttpServletResponse resp) throws IOException {
        resp.setContentType("application/json");
        resp.setCharacterEncoding("UTF-8");
        resp.setHeader("Cache-Control", "no-store");
        resp.setHeader("X-Content-Type-Options", "nosniff");
        if (req.getUserPrincipal() == null || !req.isUserInRole("booking-simulator")) {
            error(resp, 403, "Access denied");
            return;
        }
        if (!req.isSecure()) {
            error(resp, 403, "HTTPS required");
            return;
        }
        // A custom header requires a CORS preflight for cross-origin browsers.
        // This application grants no CORS permissions. Do not enable permissive CORS.
        if (!"simulate".equals(req.getHeader("X-Booking-Request"))
                || "cross-site".equals(req.getHeader("Sec-Fetch-Site"))) {
            error(resp, 403, "Same-origin booking request required");
            return;
        }
        // Check before parsing form parameters. Unknown/chunked bodies are rejected too.
        long length = req.getContentLengthLong();
        if (length < 0 || length > 1024) {
            error(resp, 413, "A request body of at most 1024 bytes is required");
            return;
        }
        String type = req.getContentType();
        if (type == null || !"application/x-www-form-urlencoded".equalsIgnoreCase(type.split(";", 2)[0].trim())) {
            error(resp, 415, "Form content type required");
            return;
        }
        String seat = parameter(req, "seatId");
        String threads = parameter(req, "threads");
        String mode = parameter(req, "mode");
        if (seat == null || !seat.matches("(?:[AB](?:[1-9]|10)|[C-J](?:[1-9]|1[0-6]))")
                || threads == null || !threads.matches("(?:[1-9]|1[0-9]|2[0-5])")
                || !"safe".equals(mode)) {
            error(resp, 400, "Use a valid seat, 1-25 threads, and safe mode");
            return;
        }
        if (!requests.tryAcquire()) {
            resp.setHeader("Retry-After", "1");
            error(resp, 429, "Simulator is busy");
            return;
        }
        try {
            List<Callable<String>> tasks = new ArrayList<>();
            for (int i = 1; i <= Integer.parseInt(threads); i++) {
                String user = "User_Thread_" + i;
                tasks.add(() -> bookSeatInDB(seat, user));
            }
            List<Future<String>> futures = workers.invokeAll(tasks, 5, TimeUnit.SECONDS);
            List<String> logs = new ArrayList<>();
            for (Future<String> future : futures) {
                try {
                    logs.add(future.get());
                } catch (CancellationException e) {
                    logs.add("TIMEOUT: Booking outcome unknown; check seat status before retrying");
                } catch (ExecutionException e) {
                    LOG.log(Level.WARNING, "Booking task failed", e.getCause());
                    logs.add("ERROR: Booking could not be completed");
                }
            }
            resp.getWriter().write("{\"logs\":[" + String.join(",", logs.stream().map(BookingServlet::json).toList()) + "]}");
        } catch (RejectedExecutionException e) {
            resp.setHeader("Retry-After", "1");
            error(resp, 503, "Simulator is busy");
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            error(resp, 503, "Request interrupted; booking outcome may be unknown");
        } finally {
            requests.release();
        }
    }

    private static String parameter(HttpServletRequest req, String name) {
        String[] values = req.getParameterValues(name);
        return values != null && values.length == 1 ? values[0] : null;
    }

    // The conditional UPDATE is atomic across threads, servlet instances and JVMs.
    // A JVM lock cannot protect a database shared by multiple application servers.
    String bookSeatInDB(String seat, String user) {
        try (Connection conn = dataSource.getConnection()) {
            conn.setAutoCommit(true);
            try (PreparedStatement update = conn.prepareStatement(
                    "UPDATE seats SET is_booked = TRUE, booked_by = ? WHERE seat_number = ? AND is_booked = FALSE")) {
                update.setQueryTimeout(2);
                update.setString(1, user);
                update.setString(2, seat);
                int changed = update.executeUpdate();
                if (changed == 1) return "SUCCESS: booked " + seat + " for " + user;
                if (changed == 0) return "REJECTED: Seat unavailable";
                LOG.severe("Seat uniqueness constraint violated");
                return "ERROR: Booking could not be completed";
            }
        } catch (SQLException e) {
            LOG.log(Level.WARNING, "Database booking failed", e);
            return "ERROR: Booking could not be confirmed; check seat status before retrying";
        }
    }

    private static void error(HttpServletResponse resp, int status, String message) throws IOException {
        resp.setStatus(status);
        resp.getWriter().write("{\"error\":" + json(message) + "}");
    }

    static String json(String value) {
        StringBuilder result = new StringBuilder("\"");
        for (char c : value.toCharArray()) {
            switch (c) {
                case '"' -> result.append("\\\"");
                case '\\' -> result.append("\\\\");
                default -> {
                    if (c < 0x20 || Character.isSurrogate(c)) result.append(String.format("\\u%04x", (int) c));
                    else result.append(c);
                }
            }
        }
        return result.append('"').toString();
    }
}
