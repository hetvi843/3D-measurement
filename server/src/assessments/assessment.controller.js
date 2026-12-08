// ASC 3D Takeoff — Assessment HTTP controller.
//
// The only layer that touches Express req/res for the Assessment module. It reads the
// tenant context (req.tenant, set by resolveTenant) and the validated DTO (req.body /
// req.query / req.params, normalized by the validate middleware), delegates to
// AssessmentService, and shapes the HTTP response. No business logic lives here.

import { assessmentService } from '../services/AssessmentService.js';

export const assessmentController = {
  // GET /assessments
  async list(req, res) {
    const result = await assessmentService.list(req.tenant, req.query);
    res.status(200).json(result); // { data: [...], pagination: {...} }
  },

  // GET /assessments/comparison?buildingId=...  (long-term comparison)
  async comparison(req, res) {
    const result = await assessmentService.comparison(req.tenant, req.query);
    res.status(200).json({ data: result });
  },

  // GET /assessments/:id
  async getOne(req, res) {
    const assessment = await assessmentService.getById(req.tenant, req.params.id);
    res.status(200).json({ data: assessment });
  },

  // POST /assessments
  async create(req, res) {
    const assessment = await assessmentService.create(req.tenant, req.body);
    res.status(201).location(`/assessments/${assessment.id}`).json({ data: assessment });
  },

  // PUT /assessments/:id
  async update(req, res) {
    const assessment = await assessmentService.update(req.tenant, req.params.id, req.body);
    res.status(200).json({ data: assessment });
  },

  // DELETE /assessments/:id  (soft delete)
  async remove(req, res) {
    await assessmentService.remove(req.tenant, req.params.id);
    res.status(204).end();
  },

  // -- Assessment Reports ----------------------------------------------------

  // GET /assessments/:id/reports
  async listReports(req, res) {
    const result = await assessmentService.listReports(req.tenant, req.params.id, req.query);
    res.status(200).json(result);
  },

  // POST /assessments/:id/reports
  async createReport(req, res) {
    const report = await assessmentService.createReport(req.tenant, req.params.id, req.body);
    res
      .status(201)
      .location(`/assessments/${req.params.id}/reports/${report.id}`)
      .json({ data: report });
  },

  // PUT /assessments/:id/reports/:reportId
  async updateReport(req, res) {
    const report = await assessmentService.updateReport(
      req.tenant,
      req.params.id,
      req.params.reportId,
      req.body
    );
    res.status(200).json({ data: report });
  },

  // -- Measurements ----------------------------------------------------------

  // GET /assessments/:id/measurements
  async listMeasurements(req, res) {
    const result = await assessmentService.listMeasurements(req.tenant, req.params.id, req.query);
    res.status(200).json(result);
  },

  // GET /assessments/:id/measurements/summary  (area/volume/dimension roll-up)
  async measurementSummary(req, res) {
    const result = await assessmentService.measurementSummary(req.tenant, req.params.id);
    res.status(200).json({ data: result });
  },

  // POST /assessments/:id/measurements
  async createMeasurement(req, res) {
    const measurement = await assessmentService.createMeasurement(
      req.tenant,
      req.params.id,
      req.body
    );
    res.status(201).json({ data: measurement });
  },
};

export default assessmentController;
