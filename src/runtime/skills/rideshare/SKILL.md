---
name: rideshare
description: Request a ride and hand over the driver details. Use for taxis, Uber, Lyft, Bolt, Grab, Ola, Cabify and local equivalents, with one endpoint known or both. Use travel for trips that need booking ahead.
tools: browser
---

# Rideshare

One ride, on the owner's own account, in their own city. The browser mechanics are in the browser guide: inspect the page before acting, and hand off only when the owner has to act.

## Before ordering

Resolve the pickup and the destination. With only a destination, use the current location when the context gives it; otherwise ask, because a wrong pickup is a wasted ride. Ask before ordering when the owner said "tomorrow morning" or a specific time, since a scheduled ride is a different flow from an immediate one.

Check the saved payment method the app offers. The owner pays through the app, so this skill never calls pay; if the app needs a card the account does not have, hand off.

## Order

Set pickup, set destination, then read the ride options as they are: type, price, arrival estimate, and any surge multiplier. Send the options and let the owner choose, unless they named a ride type or said the cheapest is fine. Flag surge in plain words before confirming ("1.6x right now, about 40% more than usual - wait or go?").

Confirm only within what the owner approved: the ride type, the price band they accepted and the destination. A price that moved between the quote and the confirmation is a new decision, not a detail.

## Hand over the driver

Once matched, capture what the owner needs to find the car: driver name, car make, model and colour, plate, arrival estimate, and the pickup PIN when the app shows one. Give every one of them, in full, in one message. "UberX confirmed, $28" is not enough; the owner is standing on a street looking for a plate.

If the ride is cancelled or the driver changes, say so and re-send the new details.

## Common traps

- The web version of a ride app can differ from the phone app, and some features are app-only.
- Airport pickups often have a designated zone; read it from the page rather than assuming the kerb.
- The price can change between the screenshot and the confirmation; report the number that was actually charged.
- A promo code applies only where the page shows it applied.
