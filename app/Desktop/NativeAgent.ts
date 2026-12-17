import { createNativeDesktopAgentHandler } from './local-discovery'

export default createNativeDesktopAgentHandler({
  service: 'openfarming',
  defaultUrl: 'https://openfarm.ing',
  defaultName: 'Open Farming',
  urlKeys: ['OPENFARM_URL', 'OPENFARMING_URL', 'OPENFARM_HOST'],
  tokenKeys: ['OPENFARM_API_TOKEN', 'OPENFARMING_TOKEN'],
  farmKeys: ['OPENFARM_FARM', 'OPENFARM_HOLDING'],
})
