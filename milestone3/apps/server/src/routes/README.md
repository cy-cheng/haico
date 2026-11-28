# Routes (Google Routes API)

`createGoogleRoutes({ fetch, now?, observe? })` implements `RoutesPort.options(fromPlaceId, toPlaceId, departAt, modes)`. It follows `places/`: the server injects a `fetch` that adds `X-Goog-Api-Key` (`withGoogleKey`), the adapter never reads the environment, failures are `ProviderError` (`UPSTREAM_UNAVAILABLE`), each request reports to `observe` as `{provider: 'google_routes', operation: 'compute'}`, and `routes/fixtures.ts` holds replay responses. `routesFromEnv(env)` returns a factory when `GOOGLE_MAPS_API_KEY` is set. `apps/server/src/index.ts` passes it to `createRouteService` (`routes/service.ts`), which checks that both stops are in the accepted version, finds their places, calls the adapter and stores the options it returns (`routes/store.ts`, table `route_options`). The planner uses the same adapter for travel times (`planner/travel.ts`). The adapter has only been run against the replay responses in `routes/fixtures.ts`, never against Google.

## Request

`POST https://routes.googleapis.com/directions/v2:computeRoutes` with `X-Goog-FieldMask` (required) and a body of `origin`/`destination` as `{ placeId }`.

| Waymark mode | Google | Notes |
|---|---|---|
| `rail`, `bus` | `TRANSIT`, `transitPreferences.allowedTravelModes` `RAIL` and/or `BUS` | One request when both are asked for. `computeAlternativeRoutes: true`, at most 3 options. Google says returned routes may still use other modes, so the steps are shown as returned. |
| `walk` | `WALK` | |
| `bike` | `BICYCLE` | An empty answer is normal where Google has no cycling data. |
| `drive` | `DRIVE` | |
| `taxi` | none | No request. Always `[]`. |

`departureTime` (RFC 3339 UTC) is sent for `TRANSIT` only. Google accepts a transit departure from 7 days in the past to 100 days ahead, and rejects a past time for the other modes, so outside that range the transit modes return `[]` and the other modes send no time. `routingPreference` and `trafficModel` are not sent: they are only valid for `DRIVE`/`TWO_WHEELER`.

## Response mapping to `RouteOption`

- `minutes`: `routes.duration`, rounded up. `null` if absent.
- `fare`: `routes.travelAdvisory.transitFare` (`Money`: `currencyCode`, `units` as a string, `nanos`). Google returns it only when it can price every step, otherwise `null`.
- `transfers`: transit steps minus one for transit routes, `null` for the other modes.
- `steps`: `legs.steps`. `transitDetails` steps become `rail` or `bus` (vehicle types `BUS`, `INTERCITY_BUS`, `TROLLEYBUS`, `SHARE_TAXI` are `bus`; everything else is `rail`) labelled `Line: from to to`. Consecutive walking steps merge into one `Walk` step.
- `id`: a content hash. The trip service rebinds it to the accepted version, the two stop IDs and the departure time (`ro-...`) and stores the option, so `choose_route` can name it later.
- An empty `{}` answer means no route: `[]`. If some modes fail and others answer, the answers are returned. If every request fails the call throws `ProviderError`.

## Endpoint

`GET /api/v1/trips/{t}/routes?version=N&from=<stopId>&to=<stopId>&modes=rail,bus` (default `rail,bus`), member only, and the member must still be able to read the trip's Discord channel. Modes are `walk`, `rail`, `bus`, `taxi`, `bike` and `drive`. 200 `RouteOption[]`, which is `[]` when either stop has no located place. The departure is the end of the `from` stop in that accepted version. 422 `INVALID_INPUT` for a bad version, mode, unknown stop, the same stop twice or stops on different days, 404 for an unknown version, 502 `UPSTREAM_UNAVAILABLE` when Google fails for every mode. Not registered (404) without `GOOGLE_MAPS_API_KEY`, and `GET /api/v1/capabilities` then says `routes: false`. Choosing one of these options is `plan` with a `choose_route` manual change, which is refused with 422 `UNSUPPORTED_COMMAND` under the same condition.

## Sources

Read for this adapter; no live call has been made.

- computeRoutes method, request body, response and `fieldMask`: https://developers.google.com/maps/documentation/routes/reference/rest/v2/TopLevel/computeRoutes
- Compute a route (headers, field mask): https://developers.google.com/maps/documentation/routes/compute_route_directions
- Transit routes (`departureTime` range, `transitPreferences`, fare field mask, `transitDetails`): https://developers.google.com/maps/documentation/routes/transit-route
- Specify locations (`placeId` waypoints): https://developers.google.com/maps/documentation/routes/specify_location
- `RouteTravelMode` (`WALK`, `BICYCLE`, `DRIVE`, `TWO_WHEELER`, `TRANSIT`; no taxi): https://developers.google.com/maps/documentation/routes/reference/rest/v2/RouteTravelMode
- `TransitPreferences` and `TransitTravelMode` (`BUS`, `SUBWAY`, `TRAIN`, `LIGHT_RAIL`, `RAIL`): https://developers.google.com/maps/documentation/routes/reference/rest/v2/TransitPreferences
- `Money`: https://developers.google.com/maps/documentation/routes/reference/rest/v2/Money

Walking, bicycling and two-wheeler routes are beta in Google's docs, and an app that shows them must show Google's warning about missing sidewalks and paths. Waymark does not show it yet. Google's docs describe `travelAdvisory.transitFare` in the transit guide's field mask but the REST reference page we could read lists only `localizedValues.transitFare`, so the fare is read from `travelAdvisory.transitFare` as the guide says and is `null` when absent.
