import { apply as mountDraft } from './features/draft/index.js'
import { apply as mountStats } from './features/stats/index.js'
import { apply as mountUsage } from './features/usage/index.js'
import { apply as mountFeedback } from './features/feedback/index.js'
import { apply as mountPersistent, createLegacyTeams } from './features/persistent/index.js'
import { apply as mountProtocol } from './features/protocol/index.js'
import { apply as mountProjectPractice } from './features/project-practice/index.js'
import { apply as mountUiCraft } from './features/ui-craft/index.js'
import { apply as mountCompanion } from './features/companion/index.js'
import { mountWork } from './features/work/index.js'

export function apply(ctx, config = {}) {
  mountDraft(ctx)
  mountStats(ctx, config.stats)
  mountUsage(ctx, config.usage)
  mountFeedback(ctx)
  const legacyTeams = createLegacyTeams()
  const persistentState = mountPersistent(ctx, legacyTeams)
  mountProtocol(ctx)
  mountProjectPractice(ctx)
  mountUiCraft(ctx)
  mountCompanion(ctx,mountWork(ctx, persistentState, legacyTeams))
}
