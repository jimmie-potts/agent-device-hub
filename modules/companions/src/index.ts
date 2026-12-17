export {createCompanionsModule, isCompanionsModule} from './module.js';
export {registration} from './registration.js';
export {companionSchemas, type CompanionState} from '@jimmie-potts/event-contracts/v2/companions';

export type {Preference, PreferenceHistory, PreferenceLibrary, PreferenceView, ActivePreference, ActivePreferences} from './preferences/model.js';

export type {Archive as CompanionArchive, CompanionMessage, ContextDocument, Conversation, DuckWidget, HistoryPage, KnowledgeView, Meaning, Persona, PersonaId} from './knowledge/model.js';

export type {CatalogIdentityRead} from './assistant/catalog-actions.js';

export type {SignalRead as ActivitySignalRead} from './activity/comparison.js';
export type {ActivityDocument, ActivityEdit, Interval as ActivityInterval, Totals as ActivityTotals} from './activity/contract.js';
