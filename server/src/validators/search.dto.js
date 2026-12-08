// ASC 3D Takeoff — Global Search request DTO (Zod).
//
// One query parameter: `q`, the free-text term typed into the header search. It is trimmed
// and length-capped (same 255 ceiling the per-module list `search` filters use). A blank
// term is rejected so the endpoint never runs an unfiltered cross-entity scan.

import { z } from 'zod';

export const searchQuerySchema = z.object({
  q: z.string().trim().min(1, 'A search term is required').max(255),
});

export default { searchQuerySchema };
