/**
 * QuizSession
 * -----------
 * Manages the authoritative question log and per-client ACK state.
 *
 * Design decisions:
 *  - Questions are stored in a plain array (index = seq - 1) so lookups are O(1).
 *  - ACK state is a Map<clientId, Set<seq>> so we can query unacknowledged questions
 *    for any client in O(n) time over the question log.
 *  - All mutations are synchronous; no fire-and-forget — a question must be committed
 *    to the log before dispatch is attempted.
 */

class QuizSession {
  constructor() {
    /** @type {Array<{seq: number, question: string, options?: string[], meta?: object}>} */
    this.questions = [];

    /** @type {Map<string, Set<number>>} clientId → Set of ACK'd sequence numbers */
    this.clientAcks = new Map();

    /** @type {Map<string, number>} clientId → last known sequence number at disconnect */
    this.clientLastSeq = new Map();

    this.nextSeq = 1;
  }

  // ─── Question Management ────────────────────────────────────────────────────

  /**
   * Commit a question to the log and assign it a sequence number.
   * Returns the stored question object with its seq.
   */
  addQuestion(questionData) {
    const question = {
      seq: this.nextSeq++,
      timestamp: Date.now(),
      ...questionData,
    };
    this.questions.push(question);
    return question;
  }

  /**
   * Get a single question by sequence number. O(1).
   */
  getBySeq(seq) {
    return this.questions[seq - 1] ?? null;
  }

  /**
   * Get all questions with seq > lastSeq that the client has NOT yet ACK'd.
   * Used by the /reconcile endpoint.
   */
  getMissedQuestions(clientId, lastSeq) {
    const ackedByClient = this.clientAcks.get(clientId) ?? new Set();
    return this.questions.filter(
      (q) => q.seq > lastSeq && !ackedByClient.has(q.seq)
    );
  }

  /**
   * Return every question ever stored (for debugging / admin).
   */
  getAllQuestions() {
    return [...this.questions];
  }

  // ─── Client & ACK Management ─────────────────────────────────────────────────

  /**
   * Register a client so we have an ACK set ready even before the first message.
   */
  registerClient(clientId) {
    if (!this.clientAcks.has(clientId)) {
      this.clientAcks.set(clientId, new Set());
    }
  }

  /**
   * Record an acknowledgment from a client for a specific sequence number.
   * Returns true if this was a new ACK, false if it was a duplicate.
   */
  recordAck(clientId, seq) {
    if (!this.clientAcks.has(clientId)) {
      this.clientAcks.set(clientId, new Set());
    }
    const acks = this.clientAcks.get(clientId);
    if (acks.has(seq)) return false; // duplicate ACK
    acks.add(seq);
    return true;
  }

  /**
   * Save the last seen sequence number for a client on disconnect,
   * so we can infer the reconcile window on reconnect.
   */
  setClientLastSeq(clientId, seq) {
    this.clientLastSeq.set(clientId, seq);
  }

  getClientLastSeq(clientId) {
    return this.clientLastSeq.get(clientId) ?? 0;
  }

  /**
   * Summary of ACK state — useful for monitoring / admin endpoints.
   */
  getClientSummary(clientId) {
    const acks = this.clientAcks.get(clientId) ?? new Set();
    const totalQuestions = this.questions.length;
    const ackedCount = acks.size;
    const missing = this.questions
      .filter((q) => !acks.has(q.seq))
      .map((q) => q.seq);

    return {
      clientId,
      totalQuestions,
      ackedCount,
      missing,
      complete: missing.length === 0,
    };
  }

  getAllClientSummaries() {
    return [...this.clientAcks.keys()].map((id) => this.getClientSummary(id));
  }
}

// Singleton session — one quiz session per server process.
// In a production system this would be scoped per quiz room/session ID.
const session = new QuizSession();

module.exports = session;
