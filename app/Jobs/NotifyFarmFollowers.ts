import { Job } from '@stacksjs/queue'
import { notifyFollowers } from '../Support/farms/notifications'

/**
 * Tells everybody who follows a farm about its new post. Each follower is told
 * once, so a retry goes on where it stopped.
 */
export default new Job({
  name: 'NotifyFarmFollowers',
  description: 'Tell the followers of a farm about its new post',
  queue: 'default',
  tries: 3,
  backoff: 60,
  timeout: 300,

  async handle(payload: { postId: number }) {
    await notifyFollowers(Number(payload.postId))
  },
})
