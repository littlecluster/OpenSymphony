# Room Booking independent review

Run the 22 draft 2 checks against a trusted, disposable RB-02 checkout.
Use a clean detached copy of the exact commit, separate from the worker.
The checkout runs Python on your machine. Keep real data, credentials and
other projects out of reach. A local preview is not a security sandbox.

Use Node 20, Git, Python 3.11 or newer with SQLite and the Playwright
dependency from the repository. Install matching Chromium once with
`npx playwright install chromium` if needed. From the repository root run

```sh
node trial/booking-review/acceptance.cjs DETACHED_CHECKOUT FULL_COMMIT_ID PLAN.md
```

Replace the arguments with the copy's path, the expected 40-character
Git commit ID and your approved Room Booking draft 2 Markdown file. The
runner fingerprints the supplied file. Check its digest against your approval
record. Supplying another plan does not generate or approve new tests.

Each case uses fresh fictional accounts and a local server bound to
127.0.0.1. The checks cover availability, booking, simultaneous claims,
access, interrupted requests, rollback, persistence, keyboard controls and
status messages at desktop and simulated phone widths. Test real devices
and spoken announcements separately.

Find screenshots and `report.json` in the printed directory under
`var/trial/booking-review/`. Keep them private. Require a zero exit,
the expected commit and tree, matching plan and script digests, clean
checkout and cleanup flags, 22 passes, zero failures and zero skips.
Preserve failed runs. Repeat on the exact new commit after a repair.
Run the builder suite and [damaged receipt checks](../receipt-tests.cjs)
separately. The reviewer exercises for hidden faults, skipped tests and
stale evidence also need their own results.

## What the sample app must provide

- `python3 -IB fixtures.py DIR` creates `rooms.db` and fictional Playwright
  sessions for Alex, Sam and an outsider. The helper checks the expected
  Northbank slots, memberships, sessions and booking records. Both rows in
  the two-booking test must store a UTC `created_at` time from that test.
  To check the reviewer, remove the timestamp default and make the column
  nullable in a disposable copy. The schema check must reject those saves.
- `python3 -IB rooms.py DIR/rooms.db --port 0` prints its loopback URL
  as the first line. The app serves the room list at the root.
- `GET /api/day` returns the current member, date, free slots and that
  member's bookings. `POST /api/bookings` accepts a numeric `slot_id`
  and returns a receipt with the slot ID, room, time and reference.
  A competing claim receives HTTP 409. The reviewer reads SQLite to
  verify the stored winner independently.
