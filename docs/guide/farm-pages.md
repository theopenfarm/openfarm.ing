---
description: "Public farm pages: how a farm makes and edits its page, how a listed farm is claimed, and how products, reviews, the map, follows and reports work."
---

# Farm pages

Every holding can have a public page at `/farms/{slug}`. The directory at
`/farms` finds them by name, place, product, offer, rating, way of farming and
whether they are open now, and shows the results on a map.

A page is its own record (`FarmProfile`), apart from the private holding
(`Farm`). Starting one copies the holding's name and region and nothing else.
Fields, flights, findings and team members never reach it.

## Making a page

Open `/dashboard/profile` and choose **Make the page**. It starts as a draft
that only the people who run the holding can open. The owner and co-managers
may change it (the `profile:write` scope); other team roles may not.

| Part | Holds |
|---|---|
| Name and story | Name, one line, longer text, founding year, size |
| Photos | A cover, a logo and up to 12 gallery photos, with captions |
| Products | Up to 40, each with a picture, price, season and whether there is any right now |
| What people find | Offers (farm shop, vending machine, visits and more), what helps on a visit (parking, toilets, card payment) and ways of farming |
| Address and contact | Address, phone, email, website, Instagram, Facebook, YouTube |
| On the map | The exact spot, or only an area |
| Opening hours | Up to a few spans per day, such as `9:00-12:00, 14:00-18:00`, and a note |
| News | News, harvest, offer or event, with a photo if you like |
| Reviews | What people wrote, each with room for an answer |

Each part saves on its own, so saving one never empties another. A page goes
online once it says what the farm is about and where it is, and once the
person's email address is confirmed. The address of a page never changes, even
when the farm is renamed, so printed QR codes keep working.

Photos are made smaller in the browser, and the server removes everything but
the picture, including where it was taken. Pages show each photo in a size that
fits its place, so a card on a phone loads a few dozen kilobytes instead of the
whole picture. Opening a photo shows it whole. A page without a cover photo gets a
drawn landscape that fits what the farm grows, always the same one.

## On the map

The farm sets a pin, types coordinates, or has its saved address looked up. It
chooses what everybody sees:

- **The exact spot** puts a pin on the page and in the directory.
- **Only the area** shows a circle around the middle of a square of about 2 by 2 km. The exact spot then appears nowhere: not on the page, in the API, in the drawn map or for search engines. Only the people who run the farm see it, in their editor.

A listing nobody runs is placed by its town, as an area.

Maps are drawn on our server with [ts-maps](https://github.com/stacksjs/ts-maps)
from OpenStreetMap data, so a page shows its map without JavaScript. **Move and
zoom the map** loads the interactive one. Tiles come from OpenFreeMap through our
server, which keeps up to 160 MB of them, so no other service learns which farm a
visitor looks at. "Farms near me" compares distances in the browser and
does not send the position.

Looking up an address asks OpenStreetMap's Nominatim, from the server, with the
address and nothing else. `config/maps.ts` picks another service, and
`MAPS_USER_AGENT` names the site to it.

The interactive map is built from `resources/maps/` into `public/farm-map.js`.
Run `bun run build:farm-map` after a change there or a new ts-maps version; a
test fails while the built file is old.

## Claiming a listed farm

A farm can be listed before it has an account here: somebody suggests it on
`/farms/suggest`, or staff bring in a list. Staff check every listing before it
is shown. Its page then says **Is this your farm?**, and the claimant proves it
in one of three ways:

| Way | What happens |
|---|---|
| Code by email | A 6-digit code goes to the address on the listing. It works for 30 minutes and 5 tries, and a listing gets at most 3 codes a day |
| File on the website | The claimant puts a token at `/.well-known/openfarm-claim.txt` on the listed website |
| Our team checks | The claimant explains in writing, and staff decide |

Some claims always go to staff: when the claimant suggested the listing
themselves (they chose the address the code would go to), and when a holding
without an owner stands behind it, because its records change hands too. A page
on a shared site such as Facebook proves nothing, so it cannot be used for the
file.

An approved claim gives the page to a holding of the claimant, or makes one,
and marks the farm as verified. Changing the farm's name afterwards removes the
mark, and so does changing the website that proved it. A farm that made its own
page can get the mark the same way.

## Following, news and reviews

- **Following** is private. The farm sees how many people follow it, never who. Followers get an in-app notification for each post, and `/following` collects the posts. A farm can post 6 times a day.
- **Reviews** open once somebody runs the page, so the farm can answer. A person can review the farm once and each of its products once, with 1 to 5 stars, a text and up to 4 photos, never as part of the farm's own team. It shows the first name and the first letter of the last name. Changing a review removes the farm's answer, because it answered other words, and the helpful votes with it.
- **Stars** of a farm count only reviews of the farm itself; each product has its own. The directory's "Best rated" draws farms with few reviews towards the middle, so one time five stars does not beat forty good ones.
- **Removing a product** keeps its reviews on the page under its name, so a bad review cannot be removed by listing the product again.
- Readers can mark a review as **helpful**, sort and search the reviews, and show only one product or one number of stars.
- **Feeds**: each page has an Atom feed of its news (`/api/farm-profiles/{slug}/updates.xml`) and a QR code of its address (`/api/farm-profiles/{slug}/qr.svg`).

## Reports and staff decisions

Everybody can report a page, a post, a product or a review, without an account. Staff
decide on `/dashboard/community`, which nobody else can open:

- **Claims** that need a person, with a warning when two people claim the same farm.
- **Reports**: leave it, hide it, or take a page back from a false claim. Taking it back deletes the products, photos, posts, place on the map and contact details the false owner added and puts the listing up for a new check.
- **Suggested farms**: list or do not list.
- **Hidden pages** can be put back. A farm cannot republish a page that staff hid.

The people concerned are told how it was decided.

## Bringing farms in

`buddy farms:directory` lists many farms at once from a JSON file, or the
holdings nobody owns ([command reference](/guide/commands#farmsdirectory)).
Every listing still waits for staff. List only what a farm publishes about
itself, and never a private person's address or number.

## The made-up farms

The three demonstration holdings have pages, written by `buddy demo:fill` from
`app/Support/content/demo-farm-pages.ts`. Each says that it is made up, and it
cannot be edited, claimed, reviewed or reported.

## Deleting

Deleting an account removes its follows, reviews, claims and reports, and the
pages of the holdings that go with it. The account's own copy of its data holds
its pages, products, posts, reviews and follows.
