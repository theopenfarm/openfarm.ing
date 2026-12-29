import type { TreeOfferingRecord, TreeUpdateRecord } from './catalog'
import type { SiteLocale } from '../translations'
import { DEMO_ARABLE_TREES } from '../content/demo-arable'
import { translationsFor } from '../translations'

type Example = keyof ReturnType<typeof translationsFor>['orchardExamples']

/** Translate only the original demonstration copy, never a grower's edits. */
export function orchardCopy(tree: Pick<TreeOfferingRecord, 'slug' | 'species' | 'treeCode'>, locale: SiteLocale) {
  const example = DEMO_ARABLE_TREES.find(row => row.slug === tree.slug && row.treeCode === tree.treeCode && row.species === tree.species)
  if (!example || !(tree.species in translationsFor('en').orchardExamples))
    return null
  const key = tree.species as Example
  const source = translationsFor('en').orchardExamples[key]
  const copy = translationsFor(locale).orchardExamples[key]

  function update<T extends Pick<TreeUpdateRecord, 'title' | 'body'>>(entry: T): T {
    if (entry.title === source.title && entry.body === source.body)
      return { ...entry, title: copy.title, body: copy.body }
    if ('harvestTitle' in source && 'harvestTitle' in copy && entry.title === source.harvestTitle && entry.body === source.harvestBody)
      return { ...entry, title: copy.harvestTitle, body: copy.harvestBody }
    return entry
  }

  function offering<T extends Pick<TreeOfferingRecord, 'name' | 'story' | 'harvestMonths' | 'boxContents' | 'latestUpdate'>>(record: T): T {
    return {
      ...record,
      name: record.name === source.name ? copy.name : record.name,
      story: record.story === source.story ? copy.story : record.story,
      harvestMonths: record.harvestMonths === source.harvestMonths ? copy.harvestMonths : record.harvestMonths,
      boxContents: record.boxContents === source.boxContents ? copy.boxContents : record.boxContents,
      latestUpdate: record.latestUpdate ? update(record.latestUpdate) : null,
    }
  }
  return { update, offering }
}
