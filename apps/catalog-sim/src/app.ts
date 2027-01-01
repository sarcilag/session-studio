import express, { type Express } from 'express';
import helmet from 'helmet';
import {
  TRACKS,
  WORKSPACES,
  PROBLEM_TYPES,
  type TrackInfo,
  type TrackId,
  type WorkspaceInfo,
} from '@mcp/shared';

export interface CatalogWorkspace extends WorkspaceInfo {
  trackDetails: TrackInfo[];
}

function withTrackDetails(workspace: WorkspaceInfo): CatalogWorkspace {
  return {
    ...workspace,
    tracks: [...workspace.tracks],
    trackDetails: workspace.tracks
      .map((trackId: TrackId) => TRACKS.find((c) => c.id === trackId))
      .filter((track): track is TrackInfo => Boolean(track)),
  };
}

const catalogWorkspaces: CatalogWorkspace[] = WORKSPACES.map(withTrackDetails);

export function createCatalogApp(): Express {
  const app = express();
  app.disable('x-powered-by');
  app.use(helmet());
  app.use(express.json({ limit: '10kb' }));

  app.get('/health', (_req, res) => {
    res.json({ status: 'ok', service: 'catalog' });
  });

  // Root liveness probe: hosting platforms may probe any listening port with HEAD/GET /.
  app.get('/', (_req, res) => {
    res.json({ status: 'ok', service: 'catalog' });
  });

  app.get('/catalog/workspaces', (_req, res) => {
    res.json({
      workspaces: catalogWorkspaces.map((workspace) => ({
        id: workspace.id,
        name: workspace.name,
        tagline: workspace.tagline,
        initials: workspace.initials,
        accent: workspace.accent,
      })),
    });
  });

  app.get('/catalog/workspaces/:workspaceId', (req, res) => {
    const workspace = catalogWorkspaces.find((item) => item.id === req.params.workspaceId);
    if (!workspace) {
      res.status(404).json({
        type: PROBLEM_TYPES.notFound,
        title: 'Workspace not found',
        status: 404,
        detail: `No catalog entry exists for workspace "${req.params.workspaceId}".`,
      });
      return;
    }
    res.json({ workspace });
  });

  app.get('/catalog/tracks', (_req, res) => {
    res.json({ tracks: TRACKS });
  });

  app.use((_req, res) => {
    res.status(404).json({
      type: PROBLEM_TYPES.notFound,
      title: 'Not found',
      status: 404,
      detail: 'The requested catalog resource does not exist.',
    });
  });

  return app;
}
