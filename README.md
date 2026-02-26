# EDAT Quiz Delivery System

A reliable real-time question delivery system built with **Node.js**, **Socket.IO**, and **Express**.

Guarantees every student receives every question — even through brief disconnections — via sequence-numbered delivery, server-side ACK tracking, and a `/reconcile` catch-up endpoint.

---

## Architecture

```
┌─────────────────────────────────────────────────────┐
│                    SERVER (port 3001)                │
│                                                     │
│  QuizSession                                        │
│  ├── questions[]          ← authoritative log       │
│  ├── clientAcks Map       ← per-client ACK state    │
│  └── getMissedQuestions() ← reconcile logic         │
│                                                     │
│  Socket.IO Events                                   │
│  ├── question (server→client)  seq-numbered         │
│  ├── ack      (client→server)  per-question ACK     │
│  ├── ack_confirmed (server→client)                  │
│  └── request_question          gap recovery         │
│                                                     │
│  REST                                               │
│  └── GET /reconcile?clientId=X&lastSeq=N            │
└──────────────┬──────────────────────────────────────┘
               │  Socket.IO + HTTP
┌──────────────▼──────────────────────────────────────┐
│                CLIENT (port 3000)                    │
│                                                     │
│  ├── Unique clientId (per browser tab)              │
│  ├── Gap detection (warns on seq jumps)             │
│  ├── Auto-ACK on receipt                            │
│  ├── Auto-reconcile on reconnect                    │
│  └── KaTeX rendering for LaTeX questions            │
└─────────────────────────────────────────────────────┘
```

---

## Quick Start (under 5 minutes)

### Prerequisites
- Node.js v18+ 
- npm

### 1. Start the server

```bash
cd server
npm install
npm start
```

Server runs on **http://localhost:3001**

### 2. Start the client

```bash
cd client
npm install
npm start
```

Client served at **http://localhost:3000**

### 3. Open the client

Open **http://localhost:3000** in your browser. The client auto-connects and begins receiving questions.

**To simulate multi-client:** open the same URL in a second browser tab. Each tab gets its own `clientId` (stored in `sessionStorage`), with independent ACK state.

---

## Key Features

### Reliable Delivery
- Every question is committed to the server's in-memory log **before** dispatch (no fire-and-forget)
- Questions carry monotonically increasing sequence numbers (`seq: 1, 2, 3…`)
- Server tracks per-client ACK state in a `Map<clientId, Set<seq>>`

### Gap Detection (Client-side)
The client compares each incoming `seq` against the last received:
```
Received seq 4 after seq 2 → WARNING: Gap detected — expected seq 3, received seq 4
```
Gaps are logged to the console and displayed visually in the UI.

### Reconciliation
On reconnect (or manual trigger), the client calls:
```
GET /reconcile?clientId=client_abc123&lastSeq=3
```
The server returns all questions with `seq > 3` that the client hasn't ACK'd:
```json
{
  "clientId": "client_abc123",
  "lastSeq": 3,
  "recovered": 2,
  "questions": [{ "seq": 4, ... }, { "seq": 5, ... }]
}
```

### LaTeX Rendering (Bonus)
Questions flagged with `latex: true` are rendered using **KaTeX**. Example question included:
> Solve: `\frac{x^2 - 1}{x + 1}`

---

## API Reference

| Method | Endpoint | Description |
|--------|----------|-------------|
| `GET` | `/reconcile?clientId=X&lastSeq=N` | Returns missed questions for a reconnecting client |
| `GET` | `/admin/questions` | View the full question log |
| `GET` | `/admin/clients` | View per-client ACK summaries |
| `POST` | `/admin/question` | Add a question and broadcast to all clients |

### POST /admin/question
```json
{
  "question": "What is 2 + 2?",
  "options": ["3", "4", "5", "6"],
  "answer": "4",
  "latex": false
}
```

---

## Socket.IO Events

| Event | Direction | Payload | Description |
|-------|-----------|---------|-------------|
| `question` | Server → Client | `{ seq, question, options, answer, latex }` | Deliver a question |
| `ack` | Client → Server | `{ clientId, seq }` | Acknowledge receipt |
| `ack_confirmed` | Server → Client | `{ seq }` | Server confirms ACK registered |
| `request_question` | Client → Server | `{ seq }` | Request a specific question by seq |

---

## Bonus Features Implemented

- ✅ **LaTeX rendering** — KaTeX renders mathematical expressions in questions
- ✅ **Multi-client simulation** — open multiple browser tabs; each has independent `clientId` and ACK state
- 🔲 **Redis persistence** — not implemented (in-memory used per spec; Redis would be a production next step)

---

## Design Notes

**Why in-memory?**
The spec permits it and it keeps the system focused. For production, Redis would replace the `Map`/`Set` structures with `HSET`/`SADD` operations for horizontal scaling across multiple server processes.

**Why sessionStorage for clientId?**
`sessionStorage` gives each browser tab its own identity (new tab = new client) while surviving page refreshes — perfect for demonstrating multi-client scenarios without requiring a login flow.

**ACK deduplication**
The server ignores duplicate ACKs (idempotent). A client can safely re-ACK a question after reconnecting without corrupting state.
