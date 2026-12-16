import { join } from 'node:path'
import { parsePlanningDeclaration } from '../app/Support/drone/planning-wire'
import { planningWorkerBundle, planWithDroneWorker } from '../app/Support/drone/planning-worker'

if (process.env.FARM_DRONE_WORKER_BUNDLE !== '1')
  throw new Error('The deployed planning worker bundle is required')

const text = await Bun.file(join(planningWorkerBundle, 'planning-declaration.json')).text()
const result = await planWithDroneWorker(text, parsePlanningDeclaration(text), AbortSignal.timeout(12_000))
if (result.status !== 'planned')
  throw new Error(`The deployed planning worker failed its reference survey (status: ${result.status})`)
if (result.preview.plan.survey.lanes.length !== 5 || Math.abs(result.preview.plan.survey.areaM2 - 2.56) > 1e-9)
  throw new Error(`The deployed planning worker returned unexpected reference survey geometry (lanes=${result.preview.plan.survey.lanes.length}, areaM2=${result.preview.plan.survey.areaM2})`)

console.log(JSON.stringify({ oracle: 'production-planning-worker', ...result.worker, surveyLanes: 5 }))
