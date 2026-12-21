---
description: "The owned flight stack, from planning through mission execution and recording, and how far its simulated behaviour is from a qualified flight controller."
---

# Flight stack

The owned stack is being built from planning through mission execution and
recording. Its current simulated behavior is not a qualified physical flight
controller. The [capability status and roadmap](/features/#implementation-status)
separates implemented software from the remaining field and hardware work.

## Owned runtime and optional drivers

The [shared drone library](https://github.com/stacksjs/drone) contains owned
runtime, sensor, estimator, simulated multirotor controls, authority/failsafe,
mission, camera/payload and diagnostics/replay paths. Agriculture planning and
synthetic collection build on those primitives. They provide bounded software
evidence, not proof of flight stability, agronomic accuracy or safe operation
around people, animals or infrastructure.

[ArduPilot](https://ardupilot.org) and [PX4](https://px4.io) are optional driver
backends alongside the owned simulated backend. The library has MAVLink
command acknowledgement, mission and parameter paths for these drivers; their
presence does not qualify a physical vehicle or authorize actuation. The
current physical boundary is receive-only telemetry. Keep an independent
flight controller and independent RC pilot authority for any eventual hardware
work. A Pi companion and this app do not replace that authority.

| Layer | Current software boundary | Remaining operation gate |
|---|---|---|
| Planning | Explicit metric routes and bounded planner outputs | Authoritative field coordinates, operator review and actual vehicle integration |
| Owned runtime | Sensor, estimator, controls, authority and missions in simulation | Separate real-time, SITL/HIL and hardware qualification |
| Optional drivers | ArduPilot/PX4 protocol paths; physical telemetry receive-only | Independently qualified hardware and deliberate command-authority integration |
| Camera and payload | Adapters and simulated capture/expiry/failure behavior | Actual payload, timing, calibration and storage qualification |
| App | Farm/field records, capability preferences and scheduled Mission records | Authenticated planning adapter, dispatch, actual execution and verified record ingestion |

## Run the shared planning and collection previews

The shared library implements a
[planning preview](https://github.com/stacksjs/drone/issues/37), with required
explicit configuration and declared farm/field identities. Normalized app
boundaries, centroid and hectares do not establish a metric coordinate
transform. A planner must not infer one or silently use a demonstration field.
CLI declarations do not establish authenticated ownership.

A plan is not collection. A
[synthetic collection preview](https://github.com/stacksjs/drone/issues/38)
is also implemented, retaining raw datasets, simulation flags and source evidence.
Run these commands from a checkout of `stacksjs/drone`, after following its
[setup guide](https://github.com/stacksjs/drone/blob/main/docs/index.md):

```sh
./buddy farming:plan examples/farming-plan.json
./buddy farming:collect examples/farming-collection.json "$HOME/new-farming-collection"
```

The collection output directory must not already exist, and its parent must
exist and be operator controlled. Both commands require explicit request files;
the committed examples describe fictional synthetic geometry. Use the
[shared integration guide](https://github.com/stacksjs/drone/blob/main/docs/open-farming.md)
for the request contracts, retained files, exit codes and failure handling.
A retained aborted or incomplete simulation is not a successful survey.

Use the authenticated app adapter below for a preview tied to a current farmer and field.
Operational dispatch, survey collection and verified evidence ingestion have separate integration gates.

Collection is also not reconstruction: capturing overlapping images does not
produce an orthophoto or a surface model. NDVI samples do not diagnose disease.
A treatment-zone demonstration does not establish a detector, machine-ready
prescription, actual application or measured crop response.

## Authenticated planning endpoint

`/dashboard/planning` opens the **Field planner**. The field picker lists active fields owned
by the signed-in farmer. Select a field and attach the version 1 JSON declaration prepared
for it. The file's farm and field IDs must match the selection. The preview shows estimated
flight distance, time, images and energy, ground sampling distance, survey lanes, and the original
file digest. Its geometry remains a declared metric model.

`GET /api/agriculture/planning-fields` returns the signed-in farmer's active fields only.
`POST /api/agriculture/planning-preview` accepts the Drone v1 planning
declaration as JSON. The server requires a current farmer session and the
framework's CSRF token. The field and farm IDs select a current field owned by
that farmer. The worker sees the exact admitted UTF-8 JSON and returns the
model and original byte digest. The app verifies the session and field snapshot
again before delivering a private, no-store response.

The Open Farming deployment builds the standalone Linux worker from the pinned
Drone source revision. The native browser and HTTP tests use the same worker
bundle as deployment. The deploy job verifies the binary, manifest and reference
declaration against the test job's digests before packaging them with the API
release. The API runs the reference survey on the server before the release is
activated. Each release keeps its own worker and manifest for rollback.

For a separately configured development installation, set the standalone
executable's absolute path in `FARM_DRONE_WORKER_PATH`, its reviewed SHA-256 in
`FARM_DRONE_WORKER_SHA256`, its platform and architecture in
`FARM_DRONE_WORKER_TARGET`, and `1` in `FARM_DRONE_WORKER_WIRE_VERSION`.
The API verifies and runs a private copy of the executable for each preview.

The route returns declared model estimates. Surveyed geometry, image
collection, flight dispatch and operational record updates have separate
requirements in the [farmer integration roadmap](https://github.com/theopenfarm/openfarm.ing/issues/2).
Production acceptance and grower testing are tracked in
[issue #3](https://github.com/theopenfarm/openfarm.ing/issues/3).

## Retain private survey evidence

An operator can import a completed Drone collection or an intact aborted,
blocked, or incomplete run. Use the collection directory and the attempt
SHA-256 from the collector's original JSON. Run the import from the API
release as its operator, with the same database and worker configuration:

```sh
./buddy surveys:import <grower-id> /absolute/path/to/retained-collection <attempt-sha256>
```

The importer checks the declared farm and field against the grower's current
ownership, copies the original files into a private workspace, and runs the
release-pinned `farming:verify` against that exact copy. The database transaction
rechecks the field revision and stores the receipt and all original bytes
together. The files are stored as Base64 with their original byte length and
SHA-256. A repeat import of the same attempt for the same field revision
returns the original receipt.

Signed-in growers can open **Saved surveys** at `/dashboard/surveys` and select
a field to review coverage, filter original files, and download the evidence.

Signed-in growers can request their current field's receipts at
`/api/agriculture/survey-evidence/fields/{farmId}/{fieldId}`. The receipt
detail at `/api/agriculture/survey-evidence/{evidenceId}` lists original file
identities. Retrieve an original with
`/api/agriculture/survey-evidence/{evidenceId}/files/{fileId}`. Downloads recheck
current ownership, original field revision, byte length and checksum.
Archived fields and transferred farms do not disclose prior receipts.

The import preserves the synthetic outcome and missing coverage. Operational
Mission status, physical measurements, and producer authentication have
separate acceptance requirements in [issue #4](https://github.com/theopenfarm/openfarm.ing/issues/4).

## Capability-specific routes

The [21 capability roadmaps](/features/#implementation-status) define intended
routes, payloads and outputs. Survey grids, repeated scouting lanes, fence
patrols, livestock moves and calibrated seeding swaths need different inputs
and failure behavior. Those domain implementations and their evidence must be
qualified separately; a marketing purpose slug is not a supported planner
operation.

Terrain, camera geometry, energy limits and exclusions must be explicit in a
route's configuration. Do not use a small synthetic survey as field-scale
coverage or positioning proof. Unknown geometry or unavailable payload data
must remain an unavailable output, not a plausible default.

## Operator and failure records

Physical integration needs a reviewed operator workflow before dispatch:

1. Record the preflight inspection, airspace/site permissions and pilot authority.
2. Bind the reviewed route, payload configuration and actual vehicle to the job.
3. Record weather, energy and link decisions with their actual sources.
4. Retain the actual flight log, trigger events and received files, including gaps.
5. Record aborts, stale data, rejected commands and incomplete coverage explicitly.

The app's existing schedule and cancellation states are records, not proof that
an aircraft launched, landed or physically stopped. A simulated abort, return
or docking result is likewise not a hardware result. Do not promote simulation
outputs into customer observations or completed operational records.

## Data offload and qualification

For eventual real collection, retain original files with hashes, match frames
to actual trigger events and flight logs, and reconcile missing or uncertain
captures before publishing a dataset. Keep planning, synthetic collection and
actual observations distinct. Successful file copying alone does not prove
calibration, reconstruction accuracy or agronomic correctness.

The owned implementation remains the project direction. Reuse the shared
library rather than duplicating estimators, controllers or protocol stacks in
the app. Optional external firmware supports separate integration paths;
physical control remains behind independent flight-controller/RC authority and
explicit qualification gates.
