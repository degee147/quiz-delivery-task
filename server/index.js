/**
 * EDAT Quiz Delivery Server
 * ─────────────────────────
 * Guarantees every connected client receives every question via:
 *   1. Sequence-numbered delivery over Socket.IO
 *   2. Per-client server-side ACK tracking
 *   3. GET /reconcile for reconnecting clients to catch up
 */

const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const cors = require('cors');
const session = require('./quizSession');

const app = express();
const srv = http.createServer(app);
const io = new Server(srv, {
  cors: { origin: '*', methods: ['GET', 'POST'] },
});

app.use(cors());
app.use(express.json());

// ─── Seed Questions ────────────────────────────────────────────────────────────
// Pre-load the question bank into the session log.
// In production these would come from a database / quiz builder.

const QUESTION_BANK = [
  {
    question: 'What is the capital of Nigeria?',
    options: ['Lagos', 'Abuja', 'Kano', 'Ibadan'],
    answer: 'Abuja',
  },
  {
    question: 'Solve: \\frac{x^2 - 1}{x + 1}',
    options: ['x - 1', 'x + 1', 'x^2', '1'],
    answer: 'x - 1',
    latex: true,
  },
  {
    question: 'Which planet is closest to the Sun?',
    options: ['Venus', 'Earth', 'Mercury', 'Mars'],
    answer: 'Mercury',
  },
  {
    question: 'Evaluate: \\int_0^1 x^2 \\, dx',
    options: ['\\frac{1}{2}', '\\frac{1}{3}', '\\frac{1}{4}', '1'],
    answer: '\\frac{1}{3}',
    latex: true,
  },
  {
    question: 'What does HTTP stand for?',
    options: [
      'HyperText Transfer Protocol',
      'High Transfer Text Protocol',
      'HyperText Transport Process',
      'None of the above',
    ],
    answer: 'HyperText Transfer Protocol',
  },
];

// Commit all questions to the log upfront — no fire-and-forget.
QUESTION_BANK.forEach((q) => session.addQuestion(q));
console.log(`[Session] ${session.getAllQuestions().length} questions loaded into log.`);

// ─── Socket.IO: Connection Handling ───────────────────────────────────────────

io.on('connection', (socket) => {
  // Clients must send their clientId as a query param: ?clientId=abc123
  const clientId = socket.handshake.query.clientId;

  if (!clientId) {
    console.warn(`[Socket] Connection rejected — no clientId provided.`);
    socket.disconnect(true);
    return;
  }

  session.registerClient(clientId);
  console.log(`[Socket] Client connected: ${clientId} (socketId: ${socket.id})`);

  // Emit all current questions to the newly connected client.
  // Each is sent individually so the client can ACK each one.
  const questions = session.getAllQuestions();
  questions.forEach((q, i) => {
    // Stagger delivery slightly to simulate real-time broadcast feel
    // and to make gap detection testable on the client side.
    setTimeout(() => {
      socket.emit('question', q);
      console.log(`[Delivery] → ${clientId} | seq ${q.seq}`);
    }, i * 300);
  });

  // ── ACK Handler ────────────────────────────────────────────────────────────
  socket.on('ack', ({ clientId: ackClientId, seq }) => {
    const id = ackClientId || clientId;
    const isNew = session.recordAck(id, seq);
    if (isNew) {
      console.log(`[ACK] ✓ ${id} acknowledged seq ${seq}`);
    } else {
      console.log(`[ACK] Duplicate ACK from ${id} for seq ${seq} — ignored`);
    }
    // Emit ACK confirmation back so client knows the server registered it
    socket.emit('ack_confirmed', { seq });
  });

  // ── Disconnect Handler ─────────────────────────────────────────────────────
  socket.on('disconnect', (reason) => {
    const summary = session.getClientSummary(clientId);
    session.setClientLastSeq(clientId, Math.max(...[...summary.missing, 0], summary.ackedCount));
    console.log(
      `[Socket] Client disconnected: ${clientId} | reason: ${reason} | ` +
      `ACK'd: ${summary.ackedCount}/${summary.totalQuestions} | ` +
      `Missing: [${summary.missing.join(', ') || 'none'}]`
    );
  });

  // ── Request for specific question (client-side gap recovery over socket) ───
  socket.on('request_question', ({ seq }) => {
    const question = session.getBySeq(seq);
    if (question) {
      socket.emit('question', question);
      console.log(`[Recovery] Resent seq ${seq} to ${clientId} via socket`);
    } else {
      socket.emit('error', { message: `Question seq ${seq} not found` });
    }
  });
});

// ─── REST: Reconciliation Endpoint ────────────────────────────────────────────

/**
 * GET /reconcile?clientId=XXX&lastSeq=N
 *
 * Returns all questions with seq > lastSeq that the client has not yet ACK'd.
 * Called by clients on reconnection to catch up on missed questions.
 */
app.get('/reconcile', (req, res) => {
  const { clientId, lastSeq } = req.query;

  if (!clientId) {
    return res.status(400).json({ error: 'clientId query parameter is required' });
  }

  const last = parseInt(lastSeq, 10);
  if (isNaN(last)) {
    return res.status(400).json({ error: 'lastSeq must be a valid integer' });
  }

  const missed = session.getMissedQuestions(clientId, last);

  console.log(
    `[Reconcile] ${clientId} | lastSeq=${last} | returning ${missed.length} missed question(s)`
  );

  return res.json({
    clientId,
    lastSeq: last,
    recovered: missed.length,
    questions: missed,
  });
});

// ─── REST: Admin / Debug Endpoints ────────────────────────────────────────────

/** GET /admin/questions — view the full question log */
app.get('/admin/questions', (req, res) => {
  res.json({ questions: session.getAllQuestions() });
});

/** GET /admin/clients — view per-client ACK summaries */
app.get('/admin/clients', (req, res) => {
  res.json({ clients: session.getAllClientSummaries() });
});

/** POST /admin/question — dynamically add a question and broadcast it */
app.post('/admin/question', (req, res) => {
  const { question, options, answer, latex } = req.body;
  if (!question) {
    return res.status(400).json({ error: 'question field is required' });
  }

  const stored = session.addQuestion({ question, options, answer, latex });
  console.log(`[Admin] New question added: seq ${stored.seq}`);

  // Broadcast to all currently connected clients
  io.emit('question', stored);
  console.log(`[Broadcast] Sent seq ${stored.seq} to all connected clients`);

  return res.status(201).json({ message: 'Question added and broadcast', question: stored });
});

// ─── Start ─────────────────────────────────────────────────────────────────────

const PORT = process.env.PORT || 3001;
srv.listen(PORT, () => {
  console.log(`\n🚀 EDAT Quiz Server running on http://localhost:${PORT}`);
  console.log(`   Socket.IO ready for client connections`);
  console.log(`   REST endpoints:`);
  console.log(`     GET  /reconcile?clientId=XXX&lastSeq=N`);
  console.log(`     GET  /admin/questions`);
  console.log(`     GET  /admin/clients`);
  console.log(`     POST /admin/question\n`);
});
