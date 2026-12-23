"""Offline EVA/1 state transitions for one community and one approved category.

Inputs are already reviewed. Caller supplies verified member IDs, human decisions
and an integer UTC clock. This module has no mailbox, authentication or model.
"""

import secrets
import sqlite3
import time
from contextlib import contextmanager


class Registry:
    def __init__(self, path, clock=lambda: int(time.time())):
        self.clock = clock
        self.db = sqlite3.connect(path, isolation_level=None)
        self.db.row_factory = sqlite3.Row
        self.db.executescript("""
            PRAGMA foreign_keys = ON;
            CREATE TABLE IF NOT EXISTS records (
                id TEXT PRIMARY KEY,
                owner TEXT NOT NULL,
                delivery TEXT NOT NULL,
                kind TEXT NOT NULL CHECK(kind IN ('REQUEST','OFFER')),
                category TEXT NOT NULL CHECK(category = 'TECH_STUDY'),
                summary TEXT NOT NULL,
                until INTEGER NOT NULL,
                state TEXT NOT NULL DEFAULT 'PENDING',
                UNIQUE(owner, delivery)
            );
            CREATE TABLE IF NOT EXISTS invitations (
                id TEXT PRIMARY KEY,
                request_id TEXT NOT NULL REFERENCES records,
                offer_id TEXT NOT NULL REFERENCES records,
                until INTEGER NOT NULL,
                request_ok INTEGER NOT NULL DEFAULT 0,
                offer_ok INTEGER NOT NULL DEFAULT 0,
                state TEXT NOT NULL DEFAULT 'OPEN',
                UNIQUE(request_id, offer_id)
            );
        """)

    def close(self):
        self.db.close()

    @contextmanager
    def _transaction(self):
        # Serialize the availability check and reservation across connections.
        self.db.execute("BEGIN IMMEDIATE")
        with self.db:
            now = self.clock()
            self.db.execute("""
                UPDATE records SET state='EXPIRED'
                WHERE state IN ('PENDING','WAITING') AND until <= ?
            """, (now,))
            self.db.execute("""
                UPDATE invitations SET state='CLOSED'
                WHERE state IN ('OPEN','READY') AND until <= ?
            """, (now,))
            yield now

    def _record(self, rid, owner=None):
        row = self.db.execute("SELECT * FROM records WHERE id=?", (rid,)).fetchone()
        if not row or (owner is not None and owner != row["owner"]):
            raise ValueError("Record unavailable")
        return row

    def submit(self, owner, delivery, kind, category, summary, until):
        """Register a reviewed draft. Aliases must share a stable delivery ID."""
        with self._transaction() as now:
            if not all(x.strip() for x in (owner, delivery, summary)):
                raise ValueError("Missing member, delivery or summary")
            old = self.db.execute(
                "SELECT id,kind,category,summary,until FROM records WHERE owner=? AND delivery=?",
                (owner, delivery),
            ).fetchone()
            if old:
                if tuple(old)[1:] != (kind, category, summary, until):
                    raise ValueError("Conflicting delivery")
                return old["id"]
            if category != "TECH_STUDY" or kind not in ("REQUEST", "OFFER"):
                raise ValueError("Outside the approved scope")
            if type(until) is not int or until <= now:
                raise ValueError("Invalid deadline")
            rid = "R-" + secrets.token_hex(12)
            self.db.execute("""
                INSERT INTO records(id,owner,delivery,kind,category,summary,until)
                VALUES (?,?,?,?,?,?,?)
            """, (rid, owner, delivery, kind, category, summary, until))
            return rid

    def member_action(self, owner, rid, action):
        with self._transaction():
            if not owner:
                raise ValueError("Missing member")
            row = self._record(rid, owner)
            if action == "STATUS":
                return row["state"]
            if action == "CONFIRM" and row["state"] == "PENDING":
                self.db.execute("UPDATE records SET state='WAITING' WHERE id=?", (rid,))
            elif action == "CANCEL" and row["state"] in ("PENDING", "WAITING"):
                self.db.execute("UPDATE records SET state='CANCELLED' WHERE id=?", (rid,))
                self.db.execute("""
                    UPDATE invitations SET state='CLOSED'
                    WHERE state IN ('OPEN','READY') AND (request_id=? OR offer_id=?)
                """, (rid, rid))
            elif action not in ("CONFIRM", "CANCEL"):
                raise ValueError("Unsupported action")
            return self._record(rid, owner)["state"]

    def available(self, kind):
        """Operator shortlist only. Hard conditions require manual review."""
        with self._transaction():
            return self.db.execute("""
                SELECT id,summary FROM records AS r
                WHERE kind=? AND state='WAITING' AND NOT EXISTS (
                    SELECT 1 FROM invitations WHERE state IN ('OPEN','READY')
                    AND r.id IN (request_id, offer_id)
                )
            """, (kind,)).fetchall()

    def propose(self, request, offer, until):
        """Operator only, after checking eligibility and both summaries."""
        with self._transaction() as now:
            a, b = self._record(request), self._record(offer)
            if (a["kind"], b["kind"]) != ("REQUEST", "OFFER") or a["owner"] == b["owner"]:
                raise ValueError("Expected two different members and opposite roles")
            if any(r["state"] != "WAITING" for r in (a, b)):
                raise ValueError("Both records must be waiting")
            if type(until) is not int or not now < until <= min(a["until"], b["until"]):
                raise ValueError("Invalid invitation deadline")
            busy = self.db.execute("""
                SELECT 1 FROM invitations
                WHERE (request_id=? AND offer_id=?) OR
                (state IN ('OPEN','READY') AND (request_id=? OR offer_id=?))
            """, (request, offer, request, offer)).fetchone()
            if busy:
                raise ValueError("Already paired or reserved")
            pid = "P-" + secrets.token_hex(12)
            self.db.execute("""
                INSERT INTO invitations(id,request_id,offer_id,until) VALUES (?,?,?,?)
            """, (pid, request, offer, until))
            return pid

    def _active(self, pid):
        invite = self.db.execute("""
            SELECT * FROM invitations WHERE id=? AND state IN ('OPEN','READY')
        """, (pid,)).fetchone()
        if not invite:
            raise ValueError("No active invitation")
        a, b = self._record(invite["request_id"]), self._record(invite["offer_id"])
        if a["state"] != "WAITING" or b["state"] != "WAITING":
            raise ValueError("Inactive record")
        return invite, a, b

    def decide(self, owner, pid, action):
        with self._transaction():
            invite, a, b = self._active(pid)
            if owner not in (a["owner"], b["owner"]) or action not in ("ACCEPT", "PASS"):
                raise ValueError("Invalid decision")
            if action == "PASS":
                self.db.execute("UPDATE invitations SET state='CLOSED' WHERE id=?", (pid,))
                return "CLOSED"
            first = invite["request_ok"] or owner == a["owner"]
            second = invite["offer_ok"] or owner == b["owner"]
            state = "READY" if first and second else "OPEN"
            self.db.execute("""
                UPDATE invitations SET request_ok=?,offer_ok=?,state=? WHERE id=?
            """, (first, second, state, pid))
            return state

    def simulate_intro(self, pid):
        """Operator-only simulation of a successful relay. Never sends email."""
        with self._transaction():
            invite, a, b = self._active(pid)
            if invite["state"] != "READY" or not (invite["request_ok"] and invite["offer_ok"]):
                raise ValueError("Both members must accept")
            self.db.execute("UPDATE invitations SET state='INTRODUCED' WHERE id=?", (pid,))
            self.db.execute("UPDATE records SET state='INTRODUCED' WHERE id IN (?,?)",
                            (a["id"], b["id"]))
            return "INTRODUCED"
