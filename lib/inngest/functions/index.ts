import 'server-only';
import { parseResumeJob } from './parseResume';
import { parsePortfolioJob } from './parsePortfolio';
import { generateRoadmapJob } from './generateRoadmap';
import { githubPushJob } from './githubPush';
import { githubSyncJob } from './githubSync';
import {
  cleanupEphemeralTablesJob,
  nightlyReadinessRefreshJob,
} from './maintenance';

export const inngestFunctions = [
  parseResumeJob,
  parsePortfolioJob,
  generateRoadmapJob,
  githubPushJob,
  githubSyncJob,
  nightlyReadinessRefreshJob,
  cleanupEphemeralTablesJob,
];
