"""Run the fictional TECH_STUDY conversation with a temporary database."""

from contextlib import closing
from datetime import datetime, timezone
from pathlib import Path
from tempfile import TemporaryDirectory

from registry import Registry


def april(day):
    return int(datetime(2027, 4, day, tzinfo=timezone.utc).timestamp())


def main():
    with TemporaryDirectory() as folder:
        path = Path(folder) / "demo.sqlite"
        with closing(Registry(path, clock=lambda: april(1))) as book:
            request = book.submit("member-A", "mail-1", "REQUEST", "TECH_STUDY",
                                  "想参加一次免费的中文 Python 线上小组，上海时间周六下午。",
                                  april(30))
            print("4 月 1 日，申请人确认登记", book.member_action("member-A", request, "CONFIRM"))

        with closing(Registry(path, clock=lambda: april(15))) as book:
            offer = book.submit("member-B", "mail-2", "OFFER", "TECH_STUDY",
                                "4 月 24 日上海时间 15:00，免费中文 Python 线上小组，余一席。",
                                april(23))
            print("两周后，组织者确认登记", book.member_action("member-B", offer, "CONFIRM"))
            candidate, = book.available("REQUEST")
            print("从重新打开的数据库找到需求", candidate["summary"])
            # The operator has checked time, language, price and eligibility.
            invite = book.propose(candidate["id"], offer, april(17))
            print("申请人接受本次邀请", book.decide("member-A", invite, "ACCEPT"))
            print("组织者也接受", book.decide("member-B", invite, "ACCEPT"))
            print("模拟一次成功的匿名中转，没有发信", book.simulate_intro(invite))


if __name__ == "__main__":
    main()
