import express, { type Express } from 'express';
import helmet from 'helmet';
import {
  CATEGORIES,
  MERCHANTS,
  PROBLEM_TYPES,
  type CategoryInfo,
  type CategoryId,
  type MerchantInfo,
} from '@mcp/shared';

export interface CatalogMerchant extends MerchantInfo {
  categoryDetails: CategoryInfo[];
}

function withCategoryDetails(merchant: MerchantInfo): CatalogMerchant {
  return {
    ...merchant,
    categories: [...merchant.categories],
    categoryDetails: merchant.categories
      .map((categoryId: CategoryId) => CATEGORIES.find((c) => c.id === categoryId))
      .filter((category): category is CategoryInfo => Boolean(category)),
  };
}

const catalogMerchants: CatalogMerchant[] = MERCHANTS.map(withCategoryDetails);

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

  app.get('/catalog/merchants', (_req, res) => {
    res.json({
      merchants: catalogMerchants.map((merchant) => ({
        id: merchant.id,
        name: merchant.name,
        tagline: merchant.tagline,
        initials: merchant.initials,
        accent: merchant.accent,
      })),
    });
  });

  app.get('/catalog/merchants/:merchantId', (req, res) => {
    const merchant = catalogMerchants.find((item) => item.id === req.params.merchantId);
    if (!merchant) {
      res.status(404).json({
        type: PROBLEM_TYPES.notFound,
        title: 'Merchant not found',
        status: 404,
        detail: `No catalog entry exists for merchant "${req.params.merchantId}".`,
      });
      return;
    }
    res.json({ merchant });
  });

  app.get('/catalog/categories', (_req, res) => {
    res.json({ categories: CATEGORIES });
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
