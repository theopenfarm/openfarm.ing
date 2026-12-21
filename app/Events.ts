import { defineEvents } from '@stacksjs/events'

declare module '@stacksjs/events' {
  interface UserRegisteredEvent {
    /** The language of the page the account was made on (`en`, `de`, `nl`); the welcome email uses it. */
    locale?: string
  }
}

/**
 * **Events Configuration**
 *
 * This configuration defines all of your events. Because Stacks is fully-typed, you may
 * hover any of the options below and the definitions will be provided. In case you
 * have any questions, feel free to reach out via Discord or GitHub Discussions.
 */
export default defineEvents({
  // eventName: ['Listener1', 'Listener2'] -> listeners default to ./app/actions/*
  'user:registered': ['SendWelcomeEmail'],

  // `DemoRequest` is observed: a visit booking mails the team, reply-to the farmer.
  'demorequest:created': ['NotifyTeamOfVisitBooking'],

  /*
   * Herding moves.
   *
   * `HerdMove` is observed, so the ORM emits these on every write.
   * `LogHerdMoveAlert` logs each authorised, aborted and completed move, and
   * fans an abort out to the holding's stream and webhook: the moment somebody
   * has to go and look at a mob. A new move has no listener; it is planned,
   * not yet flown.
   */
  'herdmove:created': [],
  'herdmove:updated': ['LogHerdMoveAlert'],
  'securityincident:created': ['FanOutSecurityIncident'],
  'securityincident:updated': ['FanOutSecurityIncidentUpdated'],
  'perimeterzone:updated': ['FanOutPerimeterZoneUpdated'],
})
