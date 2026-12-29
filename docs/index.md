---
layout: home
title: Open Farming
description: Current software, intended drone scouting and targeted treatment workflows, hardware build guides and implementation status.
titleTemplate: Autonomous drone scouting for farms
hero:
  name: Open Farming
  text: Find it, map it, treat only that.
  tagline: "Explore drone scouting and targeted treatment plans on a demonstration field, with build guides and implementation status."
  actions:
    - theme: brand
      text: Read the introduction
      link: /guide/introduction
    - theme: alt
      text: Build guide
      link: /build/
    - theme: alt
      text: View on GitHub
      link: https://github.com/theopenfarm/openfarm.ing
features:
  - title: 21 capabilities
    icon: 🛰️
    details: "Detect, act and operate. Every one documented with its sensors, its cadence, the readings it produces and the parts list behind it."
  - title: 16 use cases
    icon: 🌾
    details: "Arable, permanent crops, protected crops, grassland and livestock, and the operators running many holdings at once."
  - title: Built, not bought
    icon: 🔧
    details: "Every build page gives an open-source-first parts list with EU and US suppliers, and the in-house software that replaces the per-hectare licence."
  - title: OpenAPI 3.1 API & SDK
    icon: 📡
    details: "479 documented operations across 459 paths, plus an auto-generated TypeScript SDK. Public catalog and demo endpoints are unauthenticated and marked as sample data."
  - title: Honest about the law
    icon: ⚖️
    details: "Aerial application of plant protection products is prohibited by default in the EU. The product shape follows the rules rather than the pitch."
  - title: Deterministic demo data
    icon: 🧭
    details: "The demonstration field is generated from a fixed seed, so the database, the API and the rendered map always agree and no quoted figure can drift."
---

## Current implementation

The platform already ships the marketing site, a deterministic demonstration
field, a multi-holding farmer console (capabilities, flights, detections,
fields, seasons, herding, security, agronomy, fleet, orchard tree adoption,
surveys, replay, team RBAC, and integrations), three interactive playgrounds,
native desktop and mobile apps, and 477 OpenAPI 3.1 endpoints including signed
ISOXML and Shapefile prescription exports. Live drone dispatch in real fields
and field-validated perception models remain on the hardware and operations
roadmap.

Read the [capability status and roadmap](/features/#implementation-status) and
[flight-stack boundaries](/build/software/flight-stack) before treating an intended
workflow as a field-proven aerial operation.

## Where to start

| If you want to | Read |
|---|---|
| Understand what the product is | [Introduction](/guide/introduction) |
| See what it looks like | [The interface](/guide/interface) |
| Run this repository locally | [Quickstart](/guide/quickstart) |
| Use the farmer console | [The farmer console](/guide/dashboard) and [The field map](/guide/field-map) |
| Give a farm a public page or claim one | [Farm pages](/guide/farm-pages) |
| See every email as it arrives | [Every email](/guide/emails) |
| Understand alerts, push & Live Activities | [Notifications, alerts & Live Activities](/guide/notifications) |
| Understand the codebase & models | [Architecture](/guide/architecture) and [Commands](/guide/commands) |
| Know how a capability works | [Capabilities](/features/) |
| Know what it costs to build | [Build guide](/build/) and [Costs](/build/costs) |
| Build a modular ground rover | [Robotics (`OFR-1`)](/robotics/) and [Robotics BOM](/robotics/costs-and-bom) |
| Protect a farm and its assets | [Farm and property security](/guide/farm-security) and [Cyber-physical security](/guide/cyber-physical-security) |
| Enforce EU agronomy & livestock rules | [Agronomy & EU compliance](/guide/agronomy-compliance) and [Regulatory compliance matrix](/guide/regulatory-compliance) |
| Deploy and operate in production | [Deployment](/guide/deployment) and [Operations & backups](/guide/operations) |
| Buy the parts | [Suppliers](/build/suppliers) |
| Fly legally in the EU | [Regulation](/build/regulation) |
| Integrate with the API & TypeScript SDK | [HTTP API](/guide/api) and [Integrations & team access](/guide/integrations) |

Prices in the build pages are indicative for 2026 and carry both an EU and a US
source per line. Check the current figure before you order: sensor and airframe
pricing moves faster than documentation does.
