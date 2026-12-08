// ASC 3D Takeoff — Search HTTP controller.
//
// The only layer that touches Express req/res for Global Search. Reads the tenant context
// (req.tenant) + validated query (req.query.q), delegates to SearchService, shapes the
// response. No business logic here.

import { searchService } from '../services/SearchService.js';

export const searchController = {
  // GET /search?q=<term>
  async search(req, res) {
    const results = await searchService.search(req.tenant, req.query.q);
    res.status(200).json({ data: results });
  },
};

export default searchController;
