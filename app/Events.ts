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
   * `HerdMove` is observed, so the ORM emits these on every write. They are
   * declared here with no listeners yet because the events are the integration
   * point an operations desk needs: a move being authorised is the moment an
   * aircraft may launch, and a move being aborted is the moment somebody has
   * to go and look at a mob. Both want a notification long before they want a
   * dashboard refresh.
   */
  'herdmove:created': [],
  'herdmove:updated': ['LogHerdMoveAlert'],
  'securityincident:created': ['FanOutSecurityIncident'],
  'securityincident:updated': ['FanOutSecurityIncidentUpdated'],
  'perimeterzone:updated': ['FanOutPerimeterZoneUpdated'],
})
