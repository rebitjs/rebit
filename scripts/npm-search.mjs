import { writeFile } from 'node:fs/promises'

// Fetch on demand so the published map is reproducible and never queries npm
// from a visitor's browser. Keep the last snapshot if any request fails.
const snapshot = { date: new Date().toISOString(), searches: {} }
for (const term of ['react','vue','svelte','solid','preact']) {
  const url = 'https://registry.npmjs.org/-/v1/search?text='+term+'&size=1'
  const response = await fetch(url, { signal: AbortSignal.timeout(15000) })
  if (!response.ok) throw Error('npm search for '+term+' returned '+response.status)
  const { total } = await response.json()
  if (!Number.isSafeInteger(total) || total < 1) throw Error('Invalid npm search total for '+term)
  snapshot.searches[term] = { total, url }
  console.log(term,total)
}
await writeFile('results/overview/npm-search.json',JSON.stringify(snapshot,null,2)+'\n')
