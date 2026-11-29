# Trip status and departure timetable

The ETA panel distinguishes a bus approaching a pickup from a bus that has already passed it in the current round. The service order supplied by the resident is condo, MRT outbound, BTS Talat Phlu, MRT inbound, condo. MRT outbound remains a drop-off and is absent from the boarding choices.

The user supplied the condo waiting point as `13.731144, 100.466352`. The BTS and MRT inbound points match `src/lib/pickups.ts`.

## Stored status

Migration `002_vehicle_trip_status.sql` adds a public `trip_status` summary to `vehicle_positions`. A trigger computes this summary inside the same transaction as an accepted GPS fix. It uses the existing per-vehicle ingestion lock. Residents receive GPS and the corresponding trip status together through the existing snapshot and realtime subscription.

The summary is unknown, at the condo, or running. A running round has a stable trip ID, a departure time, and one of three stages. Before BTS, neither pickup is passed. After BTS, only BTS is passed. After MRT, both are passed. A sender session ID is unrelated to the service round and does not reset it.

Private configuration and checkpoint evidence remain in `gogo_private`. Public clients cannot read or change them. Evidence retains the previous qualified position and current confirmation candidate, rather than an accumulating location history.

## Detection rules

The detector first establishes condo presence using multiple accurate observations. A confirmed exit starts a new round. It then requires entry and departure evidence at BTS before checking MRT inbound. Observations near MRT before BTS do not mark the return pickup as passed. No stop or zero-speed reading is required at either pickup, so the detector supports an empty bus.

The initial thresholds are an 80 metre inner radius, a 150 metre outer radius, accuracy at most 30 metres, and at least two distinct observations spanning two seconds. A fix is confidently inside when distance plus its accuracy is within the inner radius. It is confidently outside when distance minus accuracy exceeds the outer radius. Departure must also move toward the next anchor. The detector does not rely on a stationary phone's bearing.

A gap longer than 60 seconds, a movement jump beyond the configured speed allowance, or an unusable fix removes confidence. The detector returns unknown and can establish a known round again at the condo. Missing condo configuration also produces unknown. A single point at a pickup cannot establish the trip stage. Duplicate or rejected ingestion packets cannot advance confirmations.

These thresholds are initial product choices. They have not been calibrated using a moving shuttle. Ordered proximity and movement infer progress under the supplied route order; they do not prove a particular road lane or the driver's actual itinerary. After a long GPS outage the system may remain unknown until the shuttle returns to the condo. This deliberately avoids reporting that a pickup is still ahead when it may have been passed during the outage.

## Timetable

The supplied image contains 21 departure times. The timetable repeats daily in Bangkok time because the supplied image specifies no weekday exception.

| Departures | Interval |
| --- | --- |
| 06:00 through 10:00 | 30 minutes |
| 10:00 through 17:00 | 60 minutes |
| 17:00 through 19:30 | 30 minutes |

The timetable labels the next scheduled departure from the condo. It does not establish actual departure, passage, cancellation, or arrival at a pickup. The end-of-day message says there is no next departure in today's timetable. A bus still completing its last round can still show ETA for an unserved pickup.

## ETA behavior

Freshness and trip status take precedence over cached route responses. Unknown shows `ยังยืนยันไม่ได้ว่ารถผ่านจุดนี้แล้วหรือยัง`. A passed pickup shows `รถผ่านจุดขึ้นรถนี้แล้ว` and the next departure according to the timetable. Condo presence shows `รถรอออกรอบที่คอนโด` with the scheduled departure.

Only a known round with the selected pickup still ahead can show the client ETA countdown. Its existing behavior remains one minute less per elapsed minute and `รถใกล้จะถึงแล้ว` at two minutes or less. Explicit refresh starts a new countdown when it succeeds. A refresh cannot erase a passed state.

Cached ETA belongs to its round. An old round's response cannot become a new round's ETA. Road geometry can remain visible independently. A detected new round does not start periodic route requests or automatically refresh an existing pickup's ETA. The resident can explicitly request the new estimate.

## Database activation

Apply migrations in numeric order to the intended Supabase database as part of the application's release. Migration 002 is additive and rerunnable. It starts existing vehicles at unknown because their earlier GPS history cannot establish a round. A vehicle must establish condo presence and departure before the new detector can identify its service stage.

The web parser treats absent, null, or malformed trip summaries as unknown while retaining valid GPS. Deploying only the web code against the old schema therefore preserves the map but cannot activate passed-pickup detection.

No production migration is applied by local verification. Never use a production database for the verification script, which creates synthetic positions inside tests.

## Verification

Run `npm run typecheck`, `npm test`, and `npm run build` for the web app. Run `tests/verify-postgres.sh` with `TEST_DATABASE_URL` pointing to an isolated disposable PostgreSQL database. The SQL tests exercise the detector and its connection to accepted ingestion transactions. `tests/postgres-concurrency.py` exercises duplicate and reordered ingestion under concurrent writers.

The browser verification script in the workspace artifact directory uses synthetic GPS summaries, route responses and a controlled clock. It checks rendered messages and request behavior. It does not constitute a real shuttle field test. The test matrix and actual run outputs are recorded with those artifacts.
