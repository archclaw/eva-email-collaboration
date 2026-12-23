import unittest
from registry import Registry


class RegistryTests(unittest.TestCase):
    def setUp(self):
        self.now = 10
        self.book = Registry(":memory:", lambda: self.now)
        self.addCleanup(self.book.close)
        self.act = self.book.member_action
        self.a = self.book.submit("a", "1", "REQUEST", "TECH_STUDY", "Free", 40)
        self.b = self.book.submit("b", "2", "OFFER", "TECH_STUDY", "Free", 30)

    def invite(self):
        self.act("a", self.a, "CONFIRM")
        self.act("b", self.b, "CONFIRM")
        return self.book.propose(self.a, self.b, 20)

    def test_draft_and_scope(self):
        self.assertEqual(self.book.available("REQUEST"), [])
        self.assertRaises(ValueError, self.book.propose, self.a, self.b, 20)
        self.assertRaises(ValueError, self.book.submit, "a", "3", "OFFER", "OTHER", "Free", 60)
        self.assertRaises(ValueError, self.act, "b", self.a, "CONFIRM")
        self.assertRaises(ValueError, self.act, "b", self.a, "STATUS")

    def test_duplicate(self):
        self.assertEqual(self.book.submit("a", "1", "REQUEST", "TECH_STUDY", "Free", 40), self.a)
        self.assertRaises(ValueError, self.book.submit, "a", "1", "REQUEST", "TECH_STUDY", "Paid", 40)
        self.act("a", self.a, "CANCEL")
        self.assertEqual(self.act("a", self.a, "CONFIRM"), "CANCELLED")

    def test_consent_and_single_use(self):
        p = self.invite()
        self.assertRaises(ValueError, self.book.decide, "c", p, "ACCEPT")
        for _ in range(2):
            self.assertEqual(self.book.decide("a", p, "ACCEPT"), "OPEN")
        self.assertRaises(ValueError, self.book.simulate_intro, p)
        self.assertEqual(self.book.decide("b", p, "ACCEPT"), "READY")
        self.assertEqual(self.book.simulate_intro(p), "INTRODUCED")
        self.assertRaises(ValueError, self.book.simulate_intro, p)

    def test_reservation_and_pass(self):
        p = self.invite()
        c = self.book.submit("c", "3", "REQUEST", "TECH_STUDY", "Free", 40)
        self.act("c", c, "CONFIRM")
        self.assertRaises(ValueError, self.book.propose, c, self.b, 20)
        self.book.decide("b", p, "PASS")
        self.assertRaises(ValueError, self.book.decide, "a", p, "ACCEPT")
        self.assertEqual(self.act("a", self.a, "STATUS"), "WAITING")
        self.book.propose(c, self.b, 20)

    def test_cancel_before_relay(self):
        p = self.invite()
        for member in ("a", "b"):
            self.book.decide(member, p, "ACCEPT")
        self.act("b", self.b, "CANCEL")
        self.assertRaises(ValueError, self.book.simulate_intro, p)
        self.assertEqual(len(self.book.available("REQUEST")), 1)

    def test_deadlines(self):
        p = self.invite()
        self.now = 20
        self.assertRaises(ValueError, self.book.decide, "b", p, "ACCEPT")
        self.assertEqual(len(self.book.available("OFFER")), 1)
        self.now = 30
        self.assertEqual(self.act("b", self.b, "STATUS"), "EXPIRED")
