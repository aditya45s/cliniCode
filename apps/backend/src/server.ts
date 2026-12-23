import 'dotenv/config'
import cors from 'cors'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import bcrypt from 'bcryptjs'
import express, { type NextFunction, type Request, type Response } from 'express'
import helmet from 'helmet'
import jwt from 'jsonwebtoken'
import multer from 'multer'
import { z } from 'zod'
import { connectDatabase } from './db.js'
import { Appointment, AuditLog, Case, Consultation, Department, Document, Doctor, Hospital, Patient, Queue, RecordVersion, Registration, RefreshToken, User } from './models.js'
import { evaluateRisk, extractStructuredFindings, generateQuestions, type CaseResponseEntry, type PatientContextInput, type RiskLevel } from './caseEngine.js'

export type Role = 'PATIENT' | 'DOCTOR' | 'DOCUMENTATION_STAFF'
export type { RiskLevel }
export const CaseStatus = { DRAFT: 'DRAFT', IN_PROGRESS: 'IN_PROGRESS', AI_ASSESSMENT_COMPLETE: 'AI_ASSESSMENT_COMPLETE', READY_FOR_CONSULTATION: 'READY_FOR_CONSULTATION', CONSULTATION_IN_PROGRESS: 'CONSULTATION_IN_PROGRESS', CONSULTATION_COMPLETED: 'CONSULTATION_COMPLETED' } as const
export const DocumentStatus = { UPLOADED: 'UPLOADED', PROCESSING: 'PROCESSING', REVIEW_REQUIRED: 'REVIEW_REQUIRED', REVIEWED: 'REVIEWED', VERIFIED: 'VERIFIED', REJECTED: 'REJECTED' } as const

type TokenPayload = { sub: string; role: Role; patientId?: string; doctorId?: string }
type AuthRequest = Request & { auth?: TokenPayload }
const app = express()
const port = Number(process.env.API_PORT ?? 4000)
const isTestProcess = process.argv.some(argument => argument === '--test' || argument.includes('test_runner'))
const jwtSecret = process.env.JWT_SECRET ?? (isTestProcess ? 'carekare-test-secret' : '')
const refreshSecret = process.env.JWT_REFRESH_SECRET ?? (isTestProcess ? 'carekare-test-refresh-secret' : '')
if (!jwtSecret || !refreshSecret) throw new Error('JWT_SECRET and JWT_REFRESH_SECRET must be configured')
const mockAuth = process.env.MOCK_AUTH !== 'false'
const uploadDirectory = path.resolve(process.env.STORAGE_LOCAL_PATH ?? 'storage')
fs.mkdirSync(uploadDirectory, { recursive: true })
app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }))
app.use(cors({ origin: true, credentials: true }))
app.use(express.json({ limit: '2mb' }))
const upload = multer({ dest: uploadDirectory, limits: { fileSize: 10 * 1024 * 1024 }, fileFilter: (_request, file, callback) => callback(null, ['application/pdf', 'image/jpeg', 'image/png'].includes(file.mimetype)) })

export function riskForText(text: string): RiskLevel { return evaluateRisk(text).level }
export function structuredFindings(complaint: string, patientContext?: PatientContextInput) { return extractStructuredFindings(complaint, patientContext) }
async function findDepartmentByName(name: string) {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return Department.findOne({ name: new RegExp(`^${escaped}$`, 'i') }).lean()
}
function mergeResponses(existing: CaseResponseEntry[] = [], incoming: CaseResponseEntry[] = []): CaseResponseEntry[] {
  const result = [...existing]
  for (const entry of incoming) {
    if (entry.questionId) {
      const idx = result.findIndex(item => item.questionId === entry.questionId)
      if (idx >= 0) {
        result[idx] = { ...entry, createdAt: new Date() }
        continue
      }
    }
    result.push({ ...entry, createdAt: new Date() })
  }
  return result
}
function hash(value: string) { return crypto.createHash('sha256').update(value).digest('hex') }
function accessToken(user: TokenPayload) { return jwt.sign(user, jwtSecret, { expiresIn: '15m' }) }
async function audit(actorId: string | undefined, action: string, entityType: string, entityId: string, metadata?: unknown) { await AuditLog.create({ actorId, action, entityType, entityId, metadata }).catch(() => undefined) }
async function issueTokens(user: { _id: unknown; role: Role; patientId?: string; doctorId?: string }) { const id = String(user._id); const refreshToken = jwt.sign({ sub: id }, refreshSecret, { expiresIn: '30d' }); await RefreshToken.create({ userId: id, tokenHash: hash(refreshToken), expiresAt: new Date(Date.now() + 30 * 86400000) }); return { accessToken: accessToken({ sub: id, role: user.role, patientId: user.patientId, doctorId: user.doctorId }), refreshToken } }
async function requireAuth(request: AuthRequest, response: Response, next: NextFunction) { const value = request.header('authorization')?.replace(/^Bearer\s+/i, ''); if (!value) return response.status(401).json({ error: 'Authentication required' }); try { request.auth = jwt.verify(value, jwtSecret) as TokenPayload; next() } catch { response.status(401).json({ error: 'Invalid or expired access token' }) } }
function requireRole(...roles: Role[]) { return (request: AuthRequest, response: Response, next: NextFunction) => roles.includes(request.auth?.role as Role) ? next() : response.status(403).json({ error: 'Insufficient permissions' }) }
async function userWithProfile(user: any) { const patient: any = await Patient.findOne({ userId: String(user?._id) }).lean(); const doctor: any = await Doctor.findOne({ userId: String(user?._id) }).lean(); return { ...user, patientId: patient?._id?.toString(), doctorId: doctor?._id?.toString(), patient, doctor } }
async function patientOf(request: AuthRequest) { return request.auth?.patientId ? Patient.findById(request.auth.patientId) : null }
async function ownedCase(request: AuthRequest, id: string) { const item: any = await Case.findById(id).lean(); if (!item || request.auth?.role === 'PATIENT' && item.patientId !== request.auth.patientId) return null; return item }

app.get('/', (_request, response) => response.json({ status: 'ok', service: 'carekare-api', health: '/health' }))
app.get('/health', (_request, response) => response.json({ status: 'ok', service: 'carekare-api', persistence: 'mongodb' }))
app.post('/auth/patient/login', async (request, response, next) => { try { const identifier = z.string().min(1).parse(request.body?.identifier); let patient: any = await Patient.findOne({ $or: [{ abhaId: identifier }, { aadhaarHash: hash(identifier) }] }).lean(); if (!patient && mockAuth) patient = await Patient.findOne().lean(); if (!patient) return response.status(401).json({ error: 'Identity not found' }); const user: any = await User.findById(patient.userId).lean(); if (!user) return response.status(503).json({ error: 'Patient account is incomplete' }); const tokens = await issueTokens({ _id: user._id, role: 'PATIENT', patientId: String(patient._id) }); await audit(String(user._id), 'LOGIN', 'Patient', String(patient._id), { mock: mockAuth }); response.json({ ...tokens, user: { id: String(user._id), role: 'PATIENT', name: patient.name, abhaId: patient.abhaId }, mock: mockAuth }) } catch (error) { next(error) } })
app.post('/auth/doctor/login', async (request, response, next) => { try { const identifier = z.string().min(1).parse(request.body?.identifier); let user: any = await User.findOne({ email: identifier, role: 'DOCTOR' }).lean(); let doctor: any = user && await Doctor.findOne({ userId: String(user._id) }).lean(); if (!doctor && /^[a-f\d]{24}$/i.test(identifier)) { doctor = await Doctor.findById(identifier).lean(); user = doctor && await User.findById(doctor.userId).lean() } if (!doctor && mockAuth) { doctor = await Doctor.findOne().lean(); user = doctor && await User.findById(doctor.userId).lean() } if (!doctor || !user) return response.status(401).json({ error: 'Invalid doctor credentials' }); if (!mockAuth && (!request.body?.password || !user.passwordHash || !(await bcrypt.compare(request.body.password, user.passwordHash)))) return response.status(401).json({ error: 'Invalid doctor credentials' }); const tokens = await issueTokens({ _id: user._id, role: 'DOCTOR', doctorId: String(doctor._id) }); await audit(String(user._id), 'LOGIN', 'Doctor', String(doctor._id), { mock: mockAuth }); response.json({ ...tokens, user: { id: String(user._id), role: 'DOCTOR', name: doctor.name, department: doctor.department }, mock: mockAuth }) } catch (error) { next(error) } })
app.post('/auth/patient/register', async (request, response, next) => { try { const data = z.object({ name: z.string().trim().min(2).max(120), abhaId: z.string().trim().min(4).max(40), email: z.string().email().optional() }).parse(request.body); if (await Patient.exists({ abhaId: data.abhaId })) return response.status(409).json({ error: 'An account already exists for this ABHA ID' }); if (data.email && await User.exists({ email: data.email })) return response.status(409).json({ error: 'An account already exists for this email' }); const user: any = await User.create({ email: data.email, role: 'PATIENT' }); const patient: any = await Patient.create({ userId: String(user._id), name: data.name, abhaId: data.abhaId }); const tokens = await issueTokens({ _id: user._id, role: 'PATIENT', patientId: String(patient._id) }); await audit(String(user._id), 'ACCOUNT_CREATED', 'Patient', String(patient._id)); response.status(201).json({ ...tokens, user: { id: String(user._id), role: 'PATIENT', name: patient.name, abhaId: patient.abhaId }, mock: mockAuth }) } catch (error) { next(error) } })
app.post('/auth/doctor/register', async (request, response, next) => { try { const data = z.object({ name: z.string().trim().min(2).max(120), email: z.string().email(), password: z.string().min(8).max(200), specialty: z.string().trim().min(2).max(120), department: z.string().trim().min(2).max(120) }).parse(request.body); if (await User.exists({ email: data.email })) return response.status(409).json({ error: 'An account already exists for this email' }); const user: any = await User.create({ email: data.email, passwordHash: await bcrypt.hash(data.password, 10), role: 'DOCTOR' }); const doctor: any = await Doctor.create({ userId: String(user._id), name: data.name, specialty: data.specialty, department: data.department }); const tokens = await issueTokens({ _id: user._id, role: 'DOCTOR', doctorId: String(doctor._id) }); await audit(String(user._id), 'ACCOUNT_CREATED', 'Doctor', String(doctor._id)); response.status(201).json({ ...tokens, user: { id: String(user._id), role: 'DOCTOR', name: doctor.name, department: doctor.department }, mock: mockAuth }) } catch (error) { next(error) } })
app.post('/auth/refresh', async (request, response, next) => { try { const raw = z.string().min(1).parse(request.body?.refreshToken); const decoded = jwt.verify(raw, refreshSecret) as { sub: string }; const record: any = await RefreshToken.findOne({ userId: decoded.sub, tokenHash: hash(raw), revokedAt: null, expiresAt: { $gt: new Date() } }).lean(); if (!record) return response.status(401).json({ error: 'Refresh token is invalid' }); const user: any = await userWithProfile(await User.findById(decoded.sub).lean()); response.json({ accessToken: accessToken({ sub: decoded.sub, role: user.role, patientId: user.patientId, doctorId: user.doctorId }) }) } catch (error) { next(error) } })
app.post('/auth/logout', requireAuth, async (request: AuthRequest, response, next) => { try { await RefreshToken.updateMany({ userId: request.auth!.sub, revokedAt: null }, { revokedAt: new Date() }); response.status(204).send() } catch (error) { next(error) } })

app.get('/patients/me', requireAuth, requireRole('PATIENT'), async (request: AuthRequest, response, next) => { try { const patient = await patientOf(request); patient ? response.json(patient) : response.status(404).json({ error: 'Patient profile not found' }) } catch (error) { next(error) } })
app.get('/patients/me/cases', requireAuth, requireRole('PATIENT'), async (request: AuthRequest, response, next) => { try { const cases: any[] = await Case.find({ patientId: request.auth!.patientId }).sort({ createdAt: -1 }).lean(); const departments = await Department.find({ _id: { $in: cases.map(item => item.departmentId).filter(Boolean) } }).lean(); response.json(cases.map(item => ({ ...item, department: departments.find(department => String(department._id) === item.departmentId) ?? null }))) } catch (error) { next(error) } })
app.get('/patients/me/documents', requireAuth, requireRole('PATIENT'), async (request: AuthRequest, response, next) => { try { response.json(await Document.find({ patientId: request.auth!.patientId }).sort({ createdAt: -1 }).lean()) } catch (error) { next(error) } })
app.get('/patients/me/history', requireAuth, requireRole('PATIENT'), async (request: AuthRequest, response, next) => { try { const patient = await patientOf(request); if (!patient) return response.status(404).json({ error: 'Patient profile not found' }); const [cases, documents, consultations, appointments, queues, registrations] = await Promise.all([Case.find({ patientId: patient._id }).sort({ createdAt: -1 }).lean(), Document.find({ patientId: patient._id, processingStatus: 'VERIFIED' }).sort({ createdAt: -1 }).lean(), Consultation.find({ patientId: patient._id }).sort({ createdAt: -1 }).lean(), Appointment.find({ patientId: patient._id }).sort({ scheduledAt: 1 }).lean(), Queue.find({ patientId: patient._id }).sort({ createdAt: -1 }).lean(), Registration.find({ patientId: patient._id }).sort({ createdAt: -1 }).lean()]); response.json({ abhaId: patient.abhaId, cases, documents, consultations, appointments, queues, registrations }) } catch (error) { next(error) } })
app.get('/departments', requireAuth, async (_request, response, next) => { try { response.json(await Department.find().sort({ name: 1 }).lean()) } catch (error) { next(error) } })
app.get('/hospitals', requireAuth, async (_request, response, next) => { try { response.json(await Hospital.find().sort({ name: 1 }).lean()) } catch (error) { next(error) } })

app.post('/cases', requireAuth, requireRole('PATIENT'), async (request: AuthRequest, response, next) => {
  try {
    const body = z.object({
      complaint: z.string().trim().min(3).max(4000),
      patientContext: z.object({
        conditions: z.array(z.string()).optional(),
        medications: z.string().optional(),
        allergies: z.string().optional(),
        additionalNotes: z.string().optional(),
      }).optional(),
      hospitalId: z.string().optional(),
      entryMode: z.enum(['STANDALONE', 'HOSPITAL_INTEGRATED']).optional(),
    }).parse(request.body)
    const patient = await patientOf(request)
    if (!patient) return response.status(404).json({ error: 'Patient profile not found' })
    const findings = structuredFindings(body.complaint, body.patientContext)
    const riskDetails = evaluateRisk(body.complaint, [], body.patientContext)
    const questions = generateQuestions(findings)
    const department: any = await findDepartmentByName(findings.recommendedDepartment)
    const hospital: any = body.hospitalId
      ? await Hospital.findById(body.hospitalId).lean()
      : department?.hospitalId
        ? await Hospital.findById(department.hospitalId).lean()
        : await Hospital.findOne().lean()
    const item: any = await Case.create({
      _id: `CK-${new Date().getFullYear()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
      patientId: String(patient._id),
      hospitalId: hospital?._id?.toString(),
      departmentId: department?._id?.toString(),
      status: riskDetails.level === 'EMERGENCY' ? CaseStatus.IN_PROGRESS : CaseStatus.AI_ASSESSMENT_COMPLETE,
      complaint: body.complaint,
      aiFindings: findings,
      riskLevel: riskDetails.level,
      riskDetails,
      questions,
      patientContext: body.patientContext ?? {},
      carePath: { entryMode: body.entryMode ?? 'STANDALONE', recommendedDepartment: findings.recommendedDepartment },
      symptoms: findings.symptoms.map(name => ({ name })),
      riskAssessments: [{ ...riskDetails, acknowledged: false, createdAt: new Date() }],
    })
    await audit(request.auth!.sub, 'CASE_CREATED', 'Case', item._id, { riskLevel: riskDetails.level, recommendedDepartment: findings.recommendedDepartment })
    response.status(201).json({ ...item.toObject(), department, hospital })
  } catch (error) { next(error) }
})

app.put('/cases/:id', requireAuth, requireRole('PATIENT'), async (request: AuthRequest, response, next) => {
  try {
    const item: any = await ownedCase(request, String(request.params.id))
    if (!item) return response.status(404).json({ error: 'Case not found or not authorized' })
    const body = z.object({
      complaint: z.string().trim().min(3).max(4000).optional(),
      symptoms: z.array(z.string().trim().min(1)).optional(),
      location: z.string().trim().nullable().optional(),
      duration: z.string().trim().nullable().optional(),
      onset: z.string().trim().nullable().optional(),
      severity: z.string().trim().nullable().optional(),
      recommendedDepartment: z.string().trim().optional(),
      patientContext: z.object({
        conditions: z.array(z.string()).optional(),
        medications: z.string().optional(),
        allergies: z.string().optional(),
        additionalNotes: z.string().optional(),
      }).optional(),
      hospitalId: z.string().optional(),
    }).parse(request.body)

    const nextComplaint = body.complaint ?? String(item.complaint ?? '')
    const nextContext: PatientContextInput = { ...(item.patientContext ?? {}), ...(body.patientContext ?? {}) }
    const recomputed = structuredFindings(nextComplaint, nextContext)
    const prevFindings = item.aiFindings ?? {}

    const nextFindings = {
      ...recomputed,
      symptoms: body.symptoms?.length ? Array.from(new Set(body.symptoms)) : (body.complaint ? recomputed.symptoms : (prevFindings.symptoms ?? recomputed.symptoms)),
      location: body.location !== undefined ? (body.location || null) : (body.complaint ? recomputed.location : (prevFindings.location ?? recomputed.location)),
      duration: body.duration !== undefined ? (body.duration || null) : (body.complaint ? recomputed.duration : (prevFindings.duration ?? recomputed.duration)),
      onset: body.onset !== undefined ? (body.onset || null) : (body.complaint ? recomputed.onset : (prevFindings.onset ?? recomputed.onset)),
      severity: body.severity !== undefined ? (body.severity || null) : (body.complaint ? recomputed.severity : (prevFindings.severity ?? recomputed.severity)),
      recommendedDepartment: body.recommendedDepartment ?? recomputed.recommendedDepartment,
    }
    nextFindings.associatedSymptoms = nextFindings.symptoms.slice(1)
    nextFindings.uncertainties = nextFindings.uncertainties.filter((entry: string) => {
      if (nextFindings.duration && /duration/i.test(entry)) return false
      if (nextFindings.severity && /severity/i.test(entry)) return false
      if (nextFindings.location && /location/i.test(entry)) return false
      if (nextFindings.medications.length && /medications/i.test(entry)) return false
      if (nextFindings.allergies.length && /allergy/i.test(entry)) return false
      return true
    })

    const riskDetails = evaluateRisk(nextComplaint, (item.responses ?? []) as CaseResponseEntry[], nextContext)
    const questions = generateQuestions(nextFindings)
    const department: any = await findDepartmentByName(nextFindings.recommendedDepartment)
    const hospitalId = body.hospitalId ?? item.hospitalId ?? department?.hospitalId
    const hospital: any = hospitalId ? await Hospital.findById(hospitalId).lean() : null

    const update: Record<string, unknown> = {
      complaint: nextComplaint,
      aiFindings: nextFindings,
      patientContext: nextContext,
      symptoms: nextFindings.symptoms.map((name: string) => ({ name })),
      riskLevel: riskDetails.level,
      riskDetails,
      questions,
      hospitalId: hospital?._id?.toString() ?? item.hospitalId,
      carePath: { ...(item.carePath ?? {}), recommendedDepartment: nextFindings.recommendedDepartment },
    }
    if (department && riskDetails.level !== 'EMERGENCY') {
      update.departmentId = String(department._id)
    }

    const updated: any = await Case.findByIdAndUpdate(item._id, {
      $set: update,
      $push: { riskAssessments: { ...riskDetails, acknowledged: false, createdAt: new Date() } },
    }, { new: true }).lean()

    await audit(request.auth!.sub, 'CASE_UPDATED', 'Case', item._id, { riskLevel: riskDetails.level, updatedFields: Object.keys(body) })
    response.json({ ...updated, department, hospital })
  } catch (error) { next(error) }
})

app.get('/cases/:id', requireAuth, async (request: AuthRequest, response, next) => { try { const item = await ownedCase(request, String(request.params.id)); item ? response.json(item) : response.status(404).json({ error: 'Case not found or not authorized' }) } catch (error) { next(error) } })

app.post('/cases/:id/responses', requireAuth, requireRole('PATIENT'), async (request: AuthRequest, response, next) => {
  try {
    const item: any = await ownedCase(request, String(request.params.id))
    if (!item) return response.status(404).json({ error: 'Case not found or not authorized' })

    const incoming: CaseResponseEntry[] = Array.isArray(request.body?.answers)
      ? request.body.answers.map((entry: any) => ({
        questionId: entry.questionId ? String(entry.questionId) : undefined,
        prompt: entry.prompt ? String(entry.prompt) : undefined,
        category: entry.category ? String(entry.category) : undefined,
        answer: entry.answer,
      }))
      : [{
        questionId: request.body?.questionId ? String(request.body.questionId) : undefined,
        prompt: request.body?.prompt ? String(request.body.prompt) : undefined,
        category: request.body?.category ? String(request.body.category) : undefined,
        answer: request.body?.answer,
      }]

    const merged = mergeResponses((item.responses ?? []) as CaseResponseEntry[], incoming)
    const riskDetails = evaluateRisk(String(item.complaint ?? ''), merged, item.patientContext ?? {})

    // Enrich AI findings with structured duration/severity from responses
    const nextFindings = { ...(item.aiFindings ?? {}) }
    for (const entry of merged) {
      if (entry.questionId === 'timeline_duration' && typeof entry.answer === 'string' && entry.answer.trim()) {
        nextFindings.duration = entry.answer
      }
      if (entry.questionId === 'severity_scale' && typeof entry.answer === 'number') {
        nextFindings.severity = entry.answer >= 75 ? `severe (${entry.answer}/100)` : entry.answer >= 40 ? `moderate (${entry.answer}/100)` : `mild (${entry.answer}/100)`
      }
    }
    if (Array.isArray(nextFindings.uncertainties)) {
      nextFindings.uncertainties = nextFindings.uncertainties.filter((entry: string) => {
        if (nextFindings.duration && /duration/i.test(entry)) return false
        if (nextFindings.severity && /severity/i.test(entry)) return false
        return true
      })
    }

    await Case.updateOne(
      { _id: item._id },
      {
        $set: { responses: merged, riskLevel: riskDetails.level, riskDetails, aiFindings: nextFindings },
        $push: { riskAssessments: { ...riskDetails, acknowledged: false, createdAt: new Date() } },
      },
    )

    response.status(201).json({
      caseId: item._id,
      responses: merged,
      aiFindings: nextFindings,
      riskLevel: riskDetails.level,
      riskDetails,
      emergency: riskDetails.emergency,
    })
  } catch (error) { next(error) }
})

app.post('/cases/:id/risk-assessment', requireAuth, requireRole('PATIENT'), async (request: AuthRequest, response, next) => {
  try {
    const item: any = await ownedCase(request, String(request.params.id))
    if (!item) return response.status(404).json({ error: 'Case not found or not authorized' })
    const riskDetails = evaluateRisk(String(item.complaint ?? ''), (item.responses ?? []) as CaseResponseEntry[], item.patientContext ?? {})
    const acknowledged = Boolean(request.body?.acknowledged)
    const assessment = { ...riskDetails, acknowledged, createdAt: new Date() }
    await Case.updateOne({ _id: item._id }, { $set: { riskLevel: riskDetails.level, riskDetails }, $push: { riskAssessments: assessment } })
    if (acknowledged) {
      await audit(request.auth!.sub, 'RISK_WARNING_ACKNOWLEDGED', 'Case', item._id, { level: riskDetails.level, reason: request.body?.reason })
    }
    response.json(assessment)
  } catch (error) { next(error) }
})

app.post('/cases/:id/department', requireAuth, requireRole('PATIENT'), async (request: AuthRequest, response, next) => {
  try {
    const item: any = await ownedCase(request, String(request.params.id))
    const departmentId = z.string().min(1).parse(request.body?.departmentId)
    const acknowledged = Boolean(request.body?.acknowledged)
    if (!item) return response.status(404).json({ error: 'Case not found or not authorized' })
    if (item.riskLevel === 'EMERGENCY') {
      return response.status(409).json({ error: 'Emergency cases cannot be routed through ordinary departments', emergency: true })
    }
    const targetDept: any = await Department.findById(departmentId).lean()
    if (!targetDept) return response.status(404).json({ error: 'Selected department not found' })

    const recommendedName = String(item.aiFindings?.recommendedDepartment ?? '')
    const isUnrelated = Boolean(recommendedName && targetDept.name.toLowerCase() !== recommendedName.toLowerCase())

    if (isUnrelated && !acknowledged && (item.riskLevel === 'MODERATE' || item.riskLevel === 'POTENTIALLY_URGENT')) {
      return response.status(409).json({
        requiresAcknowledgement: true,
        riskLevel: item.riskLevel,
        error: item.riskLevel === 'POTENTIALLY_URGENT'
          ? `Your symptoms may require prompt ${recommendedName} attention. Please explicitly acknowledge before switching to ${targetDept.name}.`
          : `We recommend ${recommendedName} based on your symptoms. Please confirm if you still want to switch to ${targetDept.name}.`,
      })
    }

    const updated: any = await Case.findByIdAndUpdate(
      item._id,
      {
        departmentId,
        carePath: { ...(item.carePath ?? {}), selectedDepartment: targetDept.name, overrideAcknowledged: isUnrelated && acknowledged },
      },
      { new: true },
    ).lean()
    await audit(request.auth!.sub, 'DEPARTMENT_CHANGED', 'Case', item._id, { from: item.departmentId, to: departmentId, targetName: targetDept.name, acknowledged })
    response.json({ ...updated, department: targetDept })
  } catch (error) { next(error) }
})

app.post('/cases/:id/summary', requireAuth, requireRole('PATIENT'), async (request: AuthRequest, response, next) => {
  try {
    const item: any = await ownedCase(request, String(request.params.id))
    if (!item) return response.status(404).json({ error: 'Case not found or not authorized' })
    const riskDetails = evaluateRisk(String(item.complaint ?? ''), (item.responses ?? []) as CaseResponseEntry[], item.patientContext ?? {})
    if (riskDetails.level === 'EMERGENCY') {
      return response.status(409).json({ error: 'Emergency guidance must be followed before routine handoff', emergency: true, riskDetails })
    }
    const department: any = item.departmentId ? await Department.findById(item.departmentId).lean() : null
    const hospital: any = item.hospitalId ? await Hospital.findById(item.hospitalId).lean() : null
    const content = {
      ...(item.aiFindings ?? {}),
      mainComplaint: item.complaint,
      riskLevel: riskDetails.level,
      riskDetails,
      responses: item.responses ?? [],
      patientContext: item.patientContext ?? {},
      selectedDepartment: department?.name ?? item.aiFindings?.recommendedDepartment ?? 'General Medicine',
      hospitalName: hospital?.name ?? null,
      disclaimer: 'CareKare AI organizes patient-provided information; a qualified doctor provides diagnosis and treatment.',
    }
    const confidence = Number(item.aiFindings?.confidence ?? 0.85)
    await Case.findByIdAndUpdate(item._id, {
      status: CaseStatus.READY_FOR_CONSULTATION,
      riskLevel: riskDetails.level,
      riskDetails,
      $push: { summaries: { content, confidence, createdAt: new Date() } },
    })
    await audit(request.auth!.sub, 'CASE_SUMMARY_FINALIZED', 'Case', item._id, { riskLevel: riskDetails.level, department: content.selectedDepartment })
    response.json({ caseId: item._id, status: CaseStatus.READY_FOR_CONSULTATION, content, confidence })
  } catch (error) { next(error) }
})

const RISK_ORDER: Record<string, number> = { EMERGENCY: 0, POTENTIALLY_URGENT: 1, MODERATE: 2, LOW: 3 }

app.get('/doctor/dashboard', requireAuth, requireRole('DOCTOR'), async (_request, response, next) => {
  try {
    const [activeCases, reportsForReview, completedConsultations, recentPatients] = await Promise.all([
      Case.countDocuments({ status: { $in: [CaseStatus.READY_FOR_CONSULTATION, CaseStatus.CONSULTATION_IN_PROGRESS, CaseStatus.AI_ASSESSMENT_COMPLETE, CaseStatus.IN_PROGRESS] } }),
      Document.countDocuments({ processingStatus: 'REVIEW_REQUIRED' }),
      Consultation.countDocuments({ status: 'COMPLETED' }),
      Patient.find().sort({ createdAt: -1 }).limit(5).select('name abhaId').lean(),
    ])
    response.json({ activeCases, reportsForReview, completedConsultations, recentPatients })
  } catch (error) { next(error) }
})

app.get('/doctor/cases', requireAuth, requireRole('DOCTOR'), async (request, response, next) => {
  try {
    const statusParam = String(request.query.status ?? 'active').toLowerCase()
    const riskParam = String(request.query.risk ?? '').toUpperCase()
    const deptParam = String(request.query.department ?? '').trim()
    const queryText = String(request.query.q ?? '').trim().toLowerCase()

    const filter: Record<string, unknown> = {}
    if (statusParam === 'active') {
      filter.status = { $in: [CaseStatus.READY_FOR_CONSULTATION, CaseStatus.CONSULTATION_IN_PROGRESS, CaseStatus.AI_ASSESSMENT_COMPLETE, CaseStatus.IN_PROGRESS] }
    } else if (statusParam === 'completed') {
      filter.status = CaseStatus.CONSULTATION_COMPLETED
    }
    if (['LOW', 'MODERATE', 'POTENTIALLY_URGENT', 'EMERGENCY'].includes(riskParam)) {
      filter.riskLevel = riskParam
    }

    const cases: any[] = await Case.find(filter).sort({ createdAt: -1 }).lean()
    const patientIds = Array.from(new Set(cases.map(item => item.patientId).filter(Boolean)))
    const deptIds = Array.from(new Set(cases.map(item => item.departmentId).filter(Boolean)))
    const hospitalIds = Array.from(new Set(cases.map(item => item.hospitalId).filter(Boolean)))
    const caseIds = cases.map(item => String(item._id))

    const [patients, departments, hospitals, docs, consultations] = await Promise.all([
      Patient.find({ _id: { $in: patientIds } }).lean(),
      Department.find({ _id: { $in: deptIds } }).lean(),
      Hospital.find({ _id: { $in: hospitalIds } }).lean(),
      Document.find({ caseId: { $in: caseIds } }).select('caseId processingStatus').lean(),
      Consultation.find({ caseId: { $in: caseIds } }).sort({ updatedAt: -1 }).select('caseId status updatedAt').lean(),
    ])

    let enriched = cases.map(item => {
      const patient: any = patients.find(p => String(p._id) === item.patientId) ?? null
      const department: any = departments.find(d => String(d._id) === item.departmentId) ?? null
      const hospital: any = hospitals.find(h => String(h._id) === item.hospitalId) ?? null
      const caseDocs = docs.filter((d: any) => d.caseId === String(item._id))
      const latestConsult: any = consultations.find((c: any) => c.caseId === String(item._id)) ?? null
      return {
        ...item,
        patient,
        department,
        hospital,
        documentsCount: caseDocs.length,
        pendingDocumentsCount: caseDocs.filter((d: any) => d.processingStatus === 'REVIEW_REQUIRED').length,
        latestConsultationStatus: latestConsult?.status ?? null,
      }
    })

    if (deptParam) {
      const deptLower = deptParam.toLowerCase()
      enriched = enriched.filter(item =>
        String(item.departmentId ?? '') === deptParam ||
        String(item.department?.name ?? item.aiFindings?.recommendedDepartment ?? '').toLowerCase() === deptLower
      )
    }

    if (queryText) {
      enriched = enriched.filter(item => {
        const hay = [
          item._id,
          item.complaint,
          item.patient?.name,
          item.patient?.abhaId,
          item.department?.name,
          item.aiFindings?.recommendedDepartment,
        ].filter(Boolean).join(' ').toLowerCase()
        return hay.includes(queryText)
      })
    }

    enriched.sort((a, b) => {
      const ra = RISK_ORDER[String(a.riskLevel ?? 'LOW')] ?? 3
      const rb = RISK_ORDER[String(b.riskLevel ?? 'LOW')] ?? 3
      if (ra !== rb) return ra - rb
      return new Date(b.createdAt ?? 0).getTime() - new Date(a.createdAt ?? 0).getTime()
    })

    response.json(enriched)
  } catch (error) { next(error) }
})

app.get('/doctor/cases/:id', requireAuth, requireRole('DOCTOR'), async (request, response, next) => {
  try {
    const item: any = await Case.findById(request.params.id).lean()
    if (!item) return response.status(404).json({ error: 'Case not found' })
    const [patient, department, hospital, documents, patientDocuments, consultations, priorCases, priorConsultations, appointments, queues, registrations] = await Promise.all([
      Patient.findById(item.patientId).lean(),
      item.departmentId ? Department.findById(item.departmentId).lean() : null,
      item.hospitalId ? Hospital.findById(item.hospitalId).lean() : null,
      Document.find({ caseId: item._id }).sort({ createdAt: -1 }).lean(),
      Document.find({ patientId: item.patientId, caseId: { $ne: item._id } }).sort({ createdAt: -1 }).limit(10).lean(),
      Consultation.find({ caseId: item._id }).sort({ updatedAt: -1 }).lean(),
      Case.find({ patientId: item.patientId, _id: { $ne: item._id } }).sort({ createdAt: -1 }).limit(10).lean(),
      Consultation.find({ patientId: item.patientId, caseId: { $ne: item._id }, status: 'COMPLETED' }).sort({ completedAt: -1, createdAt: -1 }).limit(10).lean(),
      Appointment.find({ caseId: item._id }).sort({ scheduledAt: -1 }).lean(),
      Queue.find({ caseId: item._id }).sort({ createdAt: -1 }).lean(),
      Registration.find({ caseId: item._id }).sort({ createdAt: -1 }).lean(),
    ])
    response.json({
      ...item,
      patient,
      department,
      hospital,
      documents,
      patientDocuments,
      consultations,
      history: { priorCases, priorConsultations },
      careActivity: { appointments, queues, registrations },
    })
  } catch (error) { next(error) }
})

const consultationSchema = z.object({
  caseId: z.string().min(1),
  clinicalAssessment: z.string().optional().default(''),
  clinicalNotes: z.string().optional().default(''),
  diagnoses: z.array(z.object({ name: z.string().trim().min(1), code: z.string().optional(), notes: z.string().optional(), confirmed: z.boolean().optional() })).optional(),
  diagnosis: z.array(z.object({ name: z.string().trim().min(1), code: z.string().optional(), notes: z.string().optional(), confirmed: z.boolean().optional() })).optional(),
  prescriptions: z.array(z.object({
    medicineName: z.string().trim().min(1),
    strength: z.string().optional(),
    dose: z.string().optional(),
    frequency: z.string().optional(),
    route: z.string().optional(),
    duration: z.string().optional(),
    instructions: z.string().optional(),
  })).optional(),
  prescription: z.unknown().optional(),
  investigations: z.array(z.unknown()).default([]),
  treatmentPlan: z.string().optional().default(''),
  followUp: z.unknown().optional(),
  status: z.enum(['DRAFT', 'COMPLETED']).default('DRAFT'),
})

app.post('/doctor/consultations', requireAuth, requireRole('DOCTOR'), async (request: AuthRequest, response, next) => {
  try {
    const doctor: any = await Doctor.findById(request.auth!.doctorId).lean()
    const data = consultationSchema.parse(request.body)
    const item: any = await Case.findById(data.caseId).lean()
    if (!doctor || !item) return response.status(404).json({ error: 'Doctor or case not found' })

    const normalizedDiagnoses = (data.diagnoses ?? data.diagnosis ?? []).map(d => ({ ...d, confirmed: data.status === 'COMPLETED' ? true : Boolean(d.confirmed) }))
    const normalizedPrescriptions = Array.isArray(data.prescriptions)
      ? data.prescriptions
      : Array.isArray(data.prescription)
        ? data.prescription
        : []

    if (data.status === 'COMPLETED' && !normalizedDiagnoses.length) {
      return response.status(400).json({ error: 'Doctor confirmation requires at least one diagnosis' })
    }

    const consultation: any = await Consultation.create({
      caseId: data.caseId,
      patientId: item.patientId,
      doctorId: String(doctor._id),
      clinicalAssessment: data.clinicalAssessment,
      clinicalNotes: data.clinicalNotes,
      diagnoses: normalizedDiagnoses,
      prescriptions: normalizedPrescriptions,
      investigations: data.investigations,
      treatmentPlan: data.treatmentPlan,
      followUp: data.followUp,
      status: data.status,
      completedAt: data.status === 'COMPLETED' ? new Date() : undefined,
    })

    await Case.findByIdAndUpdate(item._id, {
      status: data.status === 'COMPLETED' ? CaseStatus.CONSULTATION_COMPLETED : CaseStatus.CONSULTATION_IN_PROGRESS,
    })

    if (data.status === 'COMPLETED') {
      await RecordVersion.create({
        recordId: String(consultation._id),
        patientId: item.patientId,
        version: 1,
        structuredRecord: {
          diagnoses: normalizedDiagnoses,
          prescriptions: normalizedPrescriptions,
          investigations: data.investigations,
          treatmentPlan: data.treatmentPlan,
          followUp: data.followUp,
        },
        createdBy: request.auth!.sub,
        role: request.auth!.role,
        reason: 'Consultation completed by doctor',
      })
    }

    await audit(request.auth!.sub, data.status === 'COMPLETED' ? 'CONSULTATION_COMPLETED' : 'CONSULTATION_SAVED_DRAFT', 'Consultation', String(consultation._id), { caseId: item._id, status: data.status })
    response.status(201).json(consultation)
  } catch (error) { next(error) }
})

app.put('/doctor/consultations/:id', requireAuth, requireRole('DOCTOR'), async (request: AuthRequest, response, next) => {
  try {
    const existing: any = await Consultation.findById(request.params.id).lean()
    if (!existing) return response.status(404).json({ error: 'Consultation not found' })
    if (existing.status === 'COMPLETED') return response.status(409).json({ error: 'Completed consultations cannot be overwritten' })

    const data = consultationSchema.partial().parse({ ...request.body, caseId: existing.caseId })
    const normalizedDiagnoses = data.diagnoses ?? data.diagnosis ?? existing.diagnoses ?? []
    const normalizedPrescriptions = Array.isArray(data.prescriptions)
      ? data.prescriptions
      : Array.isArray(data.prescription)
        ? data.prescription
        : (existing.prescriptions ?? [])
    const nextStatus = data.status ?? existing.status ?? 'DRAFT'

    if (nextStatus === 'COMPLETED' && !normalizedDiagnoses.length) {
      return response.status(400).json({ error: 'Doctor confirmation requires at least one diagnosis' })
    }

    const updated: any = await Consultation.findByIdAndUpdate(
      existing._id,
      {
        $set: {
          clinicalAssessment: data.clinicalAssessment ?? existing.clinicalAssessment,
          clinicalNotes: data.clinicalNotes ?? existing.clinicalNotes,
          diagnoses: normalizedDiagnoses.map((d: any) => ({ ...d, confirmed: nextStatus === 'COMPLETED' ? true : Boolean(d.confirmed) })),
          prescriptions: normalizedPrescriptions,
          investigations: data.investigations ?? existing.investigations ?? [],
          treatmentPlan: data.treatmentPlan ?? existing.treatmentPlan,
          followUp: data.followUp !== undefined ? data.followUp : existing.followUp,
          status: nextStatus,
          completedAt: nextStatus === 'COMPLETED' ? new Date() : undefined,
        },
      },
      { new: true },
    ).lean()

    await Case.findByIdAndUpdate(existing.caseId, {
      status: nextStatus === 'COMPLETED' ? CaseStatus.CONSULTATION_COMPLETED : CaseStatus.CONSULTATION_IN_PROGRESS,
    })

    if (nextStatus === 'COMPLETED') {
      await RecordVersion.create({
        recordId: String(updated._id),
        patientId: existing.patientId,
        version: 1,
        structuredRecord: {
          diagnoses: updated.diagnoses,
          prescriptions: updated.prescriptions,
          investigations: updated.investigations,
          treatmentPlan: updated.treatmentPlan,
          followUp: updated.followUp,
        },
        createdBy: request.auth!.sub,
        role: request.auth!.role,
        reason: 'Consultation completed by doctor',
      })
    }

    await audit(request.auth!.sub, nextStatus === 'COMPLETED' ? 'CONSULTATION_COMPLETED' : 'CONSULTATION_UPDATED_DRAFT', 'Consultation', String(updated._id), { caseId: existing.caseId, status: nextStatus })
    response.json(updated)
  } catch (error) { next(error) }
})

app.post('/documents/upload', requireAuth, requireRole('PATIENT'), upload.single('file'), async (request: AuthRequest, response, next) => { try { if (!request.file) return response.status(400).json({ error: 'A PDF, JPG, JPEG, or PNG file is required' }); const patient = await patientOf(request); if (!patient) return response.status(404).json({ error: 'Patient profile not found' }); const fileHash = await new Promise<string>((resolve, reject) => { const stream = fs.createReadStream(request.file!.path); const digest = crypto.createHash('sha256'); stream.on('data', chunk => digest.update(chunk)); stream.on('end', () => resolve(digest.digest('hex'))); stream.on('error', reject) }); const item = await Document.create({ patientId: String(patient._id), caseId: request.body.caseId, type: request.body.type ?? 'OTHER', fileName: request.file.originalname, storagePath: request.file.path, mimeType: request.file.mimetype, fileSize: request.file.size, fileHash, processingStatus: DocumentStatus.UPLOADED }); response.status(201).json(item) } catch (error) { next(error) } })
app.get('/documents/:id', requireAuth, async (request: AuthRequest, response, next) => { try { const item: any = await Document.findById(request.params.id).lean(); if (!item || request.auth?.role === 'PATIENT' && item.patientId !== request.auth.patientId) return response.status(404).json({ error: 'Document not found or not authorized' }); response.json(item) } catch (error) { next(error) } })
app.get('/documents/:id/original', requireAuth, async (request: AuthRequest, response, next) => { try { const item: any = await Document.findById(request.params.id).lean(); if (!item || request.auth?.role === 'PATIENT' && item.patientId !== request.auth.patientId || !fs.existsSync(item.storagePath)) return response.status(404).json({ error: 'Original file is unavailable' }); response.type(item.mimeType).sendFile(path.resolve(item.storagePath)) } catch (error) { next(error) } })
app.post('/documents/:id/process', requireAuth, async (request, response, next) => { try { const item: any = await Document.findById(request.params.id).lean(); if (!item) return response.status(404).json({ error: 'Document not found' }); const extractedData = item.type === 'PRESCRIPTION' ? { diagnosis: 'Gastroesophageal reflux', medicines: [{ medicineName: 'Pantoprazole', dose: '40 mg', frequency: 'Once daily', duration: '14 days' }] } : { results: [{ testName: 'Hemoglobin', value: '12.5', unit: 'g/dL', referenceRange: '12-16 g/dL', flag: 'NORMAL' }] }; const version = (item.versions?.length ?? 0) + 1; const updated = await Document.findByIdAndUpdate(item._id, { processingStatus: DocumentStatus.REVIEW_REQUIRED, classification: item.type, classificationConfidence: 0.94, rawText: 'Mock OCR text extracted from the original document.', extractedData, extractionConfidence: 0.94, $push: { versions: { version, data: extractedData, createdAt: new Date() } } }, { new: true }).lean(); response.json(updated) } catch (error) { next(error) } })
app.get('/doctor/documents', requireAuth, requireRole('DOCTOR', 'DOCUMENTATION_STAFF'), async (_request, response, next) => { try { const documents: any[] = await Document.find({ processingStatus: 'REVIEW_REQUIRED' }).sort({ createdAt: 1 }).lean(); const patients = await Patient.find({ _id: { $in: documents.map(item => item.patientId) } }).lean(); response.json(documents.map(item => ({ ...item, patient: patients.find(patient => String(patient._id) === item.patientId) ?? null }))) } catch (error) { next(error) } })
app.post('/documents/:id/review', requireAuth, requireRole('DOCTOR', 'DOCUMENTATION_STAFF'), async (request: AuthRequest, response, next) => { try { const action = z.enum(['VERIFY', 'EDIT', 'REJECT', 'MARK_UNRELATED']).parse(request.body?.action); const item: any = await Document.findById(request.params.id).lean(); if (!item) return response.status(404).json({ error: 'Document not found' }); const status = action === 'VERIFY' ? DocumentStatus.VERIFIED : action === 'REJECT' || action === 'MARK_UNRELATED' ? DocumentStatus.REJECTED : DocumentStatus.REVIEWED; const update: any = { processingStatus: status, $push: { reviews: { action, reviewerId: request.auth!.sub, notes: request.body?.notes, createdAt: new Date() } } }; if (action === 'EDIT' && request.body?.structuredData) { update.extractedData = request.body.structuredData; update.$push.versions = { version: (item.versions?.length ?? 0) + 1, data: request.body.structuredData, createdAt: new Date() } } const saved: any = await Document.findByIdAndUpdate(item._id, update, { new: true }).lean(); if (action === 'VERIFY') await RecordVersion.create({ recordId: String(item._id), patientId: item.patientId, version: 1, structuredRecord: item.extractedData, createdBy: request.auth!.sub, role: request.auth!.role }); response.json(saved) } catch (error) { next(error) } })

app.get('/appointments/availability', requireAuth, async (_request, response, next) => { try { const doctors: any[] = await Doctor.find().limit(10).lean(); response.json(doctors.map(doctor => ({ doctorId: String(doctor._id), doctorName: doctor.name, specialty: doctor.specialty, department: doctor.department, scheduledAt: new Date(Date.now() + 86400000).toISOString(), available: true }))) } catch (error) { next(error) } })
app.post('/appointments', requireAuth, requireRole('PATIENT'), async (request: AuthRequest, response, next) => { try { const data = z.object({ caseId: z.string().optional(), doctorId: z.string(), departmentId: z.string().optional(), hospitalId: z.string().optional(), scheduledAt: z.string().datetime() }).parse(request.body); response.status(201).json(await Appointment.create({ ...data, patientId: request.auth!.patientId, scheduledAt: new Date(data.scheduledAt), status: 'BOOKED' })) } catch (error) { next(error) } })
app.get('/appointments', requireAuth, requireRole('PATIENT'), async (request: AuthRequest, response, next) => { try { response.json(await Appointment.find({ patientId: request.auth!.patientId }).sort({ scheduledAt: 1 }).lean()) } catch (error) { next(error) } })
app.post('/queues/join', requireAuth, requireRole('PATIENT'), async (request: AuthRequest, response, next) => { try { const count = await Queue.countDocuments({ status: 'WAITING', departmentId: request.body.departmentId }); response.status(201).json(await Queue.create({ ...request.body, patientId: request.auth!.patientId, token: `A${String(count + 1).padStart(2, '0')}`, position: count + 1, status: 'WAITING' })) } catch (error) { next(error) } })
app.post('/registrations', requireAuth, requireRole('PATIENT'), async (request: AuthRequest, response, next) => { try { response.status(201).json(await Registration.create({ ...request.body, patientId: request.auth!.patientId, registrationNumber: `REG-${Date.now().toString().slice(-8)}`, status: 'CREATED' })) } catch (error) { next(error) } })

app.use((_request, response) => response.status(404).json({ error: 'Route not found' }))
app.use((error: unknown, _request: Request, response: Response, _next: NextFunction) => { console.error(error); const message = error instanceof Error ? error.message : ''; if (message.includes('File type') || error instanceof multer.MulterError) return response.status(400).json({ error: 'Upload a PDF, JPG, JPEG, or PNG file up to 10 MB' }); response.status(500).json({ error: 'Unexpected server error' }) })
export async function seedIfEmpty() {
  const patientCount = await Patient.countDocuments()
  if (patientCount === 0) {
    console.log('Database is empty. Seeding initial demo records...')
    const passwordHash = bcrypt.hashSync('CareKareDemo2026!', 10)
    const [city, sunrise] = await Hospital.create([{ name: 'City Care Hospital' }, { name: 'Sunrise Medical Centre' }])
    const [general, gastro, cardiology, diagnostics] = await Department.create([
      { name: 'General Medicine', hospitalId: String(city._id) },
      { name: 'Gastroenterology', hospitalId: String(city._id) },
      { name: 'Cardiology', hospitalId: String(city._id) },
      { name: 'Diagnostics', hospitalId: String(sunrise._id) },
    ])
    const patientSeeds = [
      { email: 'ananya@carekare.demo', name: 'Ananya Sharma', abhaId: '91-4821-6630-1198' },
      { email: 'ravi@carekare.demo', name: 'Ravi Kumar', abhaId: '91-4821-6630-2209' },
      { email: 'meera@carekare.demo', name: 'Meera Iyer', abhaId: '91-4821-6630-3310' },
    ]
    const patients = []
    for (const seed of patientSeeds) {
      const user: any = await User.create({ email: seed.email, passwordHash, role: 'PATIENT' })
      patients.push(await Patient.create({ userId: String(user._id), name: seed.name, abhaId: seed.abhaId }))
    }
    const doctorSeeds = [
      { email: 'doctor@carekare.demo', name: 'Dr. Rohan Mehta', specialty: 'General Medicine', department: 'General Medicine' },
      { email: 'kavya@carekare.demo', name: 'Dr. Kavya Nair', specialty: 'Gastroenterology', department: 'Gastroenterology' },
    ]
    const doctors = []
    for (const seed of doctorSeeds) {
      const user: any = await User.create({ email: seed.email, passwordHash, role: 'DOCTOR' })
      doctors.push(await Doctor.create({ userId: String(user._id), name: seed.name, specialty: seed.specialty, department: seed.department }))
    }
    const sampleCases: any[] = [
      { _id: 'CK-2026-0091', patientId: String(patients[0]._id), departmentId: String(gastro._id), status: 'READY_FOR_CONSULTATION', complaint: 'Stomach discomfort and nausea for three days', riskLevel: 'LOW' },
      { _id: 'CK-2026-0074', patientId: String(patients[0]._id), departmentId: String(general._id), status: 'CONSULTATION_COMPLETED', complaint: 'Seasonal cough since Monday', riskLevel: 'LOW' },
      { _id: 'CK-2026-0112', patientId: String(patients[1]._id), departmentId: String(general._id), status: 'DRAFT', complaint: 'Persistent headache', riskLevel: 'MODERATE' },
      { _id: 'CK-2026-0108', patientId: String(patients[2]._id), departmentId: String(cardiology._id), status: 'IN_PROGRESS', complaint: 'Severe chest discomfort', riskLevel: 'POTENTIALLY_URGENT' },
    ]
    await Case.insertMany(sampleCases.map(item => ({ ...item, aiFindings: { symptoms: item.complaint.split(' ').slice(0, 4), recommendedDepartment: item.departmentId === String(gastro._id) ? 'Gastroenterology' : 'General Medicine', confidence: 0.92 }, riskAssessments: [{ level: item.riskLevel, action: 'ROUTINE_CARE' }] })))
    await Document.create({ patientId: String(patients[0]._id), caseId: 'CK-2026-0091', type: 'LAB_REPORT', fileName: 'Blood test report.pdf', storagePath: 'demo/blood-test-report.pdf', mimeType: 'application/pdf', fileSize: 128000, fileHash: 'demo-lab-hash', processingStatus: 'REVIEW_REQUIRED', classification: 'Lab Report', extractedData: { results: [{ testName: 'Hemoglobin', value: '12.5', unit: 'g/dL', referenceRange: '12-16 g/dL' }] }, extractionConfidence: 0.94 })
    await Document.create({ patientId: String(patients[0]._id), caseId: 'CK-2026-0091', type: 'PRESCRIPTION', fileName: 'Previous prescription.pdf', storagePath: 'demo/previous-prescription.pdf', mimeType: 'application/pdf', fileSize: 89000, fileHash: 'demo-prescription-hash', processingStatus: 'VERIFIED', classification: 'Prescription', extractedData: { diagnosis: 'GERD', medicines: [{ medicineName: 'Pantoprazole', dose: '40 mg', frequency: 'Once daily', duration: '14 days' }] }, extractionConfidence: 0.96 })
    await Consultation.create({ caseId: 'CK-2026-0074', patientId: String(patients[0]._id), doctorId: String(doctors[0]._id), clinicalAssessment: 'Symptoms consistent with a self-limited seasonal cough.', clinicalNotes: 'Demo completed consultation.', diagnoses: [{ name: 'Seasonal cough', confirmed: true }], prescriptions: [{ items: [{ medicineName: 'Supportive care', duration: '5 days' }] }], treatmentPlan: 'Continue supportive care and return if symptoms worsen.', status: 'COMPLETED', completedAt: new Date() })
    await Appointment.create({ patientId: String(patients[0]._id), caseId: 'CK-2026-0091', doctorId: String(doctors[1]._id), hospitalId: String(city._id), departmentId: String(gastro._id), scheduledAt: new Date(Date.now() + 86400000), status: 'BOOKED' })
    await Queue.create({ patientId: String(patients[1]._id), caseId: 'CK-2026-0112', hospitalId: String(city._id), departmentId: String(general._id), token: 'A23', position: 5, status: 'WAITING' })
    await Registration.create({ patientId: String(patients[2]._id), caseId: 'CK-2026-0108', hospitalId: String(sunrise._id), departmentId: String(diagnostics._id), registrationNumber: 'REG-26090101', status: 'CREATED' })
    console.log('Seeded initial demo records successfully.')
  }
}

function startSelfPing() {
  const targetUrl = process.env.RENDER_EXTERNAL_URL ?? process.env.SELF_PING_URL ?? `http://localhost:${port}`
  const intervalMs = 10 * 60 * 1000
  setInterval(() => {
    fetch(`${targetUrl}/health`)
      .then(res => res.json())
      .then(() => console.log(`[Self-Ping] Keep-alive heartbeat sent to ${targetUrl}/health`))
      .catch(err => console.warn('[Self-Ping] Keep-alive error:', err.message))
  }, intervalMs)
  console.log(`[Self-Ping] Keep-alive timer active (every 10 mins) targeting ${targetUrl}`)
}

const CORE_DEPARTMENTS = [
  'General Medicine',
  'Gastroenterology',
  'Cardiology',
  'Pulmonology',
  'Neurology',
  'Orthopedics',
  'Dermatology',
  'ENT',
  'Diagnostics',
]

async function ensureCoreDepartments() {
  let primaryHospital: any = await Hospital.findOne().lean()
  if (!primaryHospital) {
    primaryHospital = await Hospital.create({ name: 'City Care Hospital' })
  }
  const existing: any[] = await Department.find().lean()
  const existingNames = new Set(existing.map(d => String(d.name).toLowerCase()))
  const missing = CORE_DEPARTMENTS.filter(name => !existingNames.has(name.toLowerCase()))
  if (missing.length > 0) {
    await Department.insertMany(missing.map(name => ({ name, hospitalId: String(primaryHospital._id) })))
    console.log(`Added missing core departments: ${missing.join(', ')}`)
  }
}

if (process.env.NODE_ENV !== 'test' && !isTestProcess) {
  connectDatabase().then(async () => {
    await seedIfEmpty().catch(err => console.error('Auto-seed error:', err))
    await ensureCoreDepartments().catch(err => console.error('Department sync error:', err))
    app.listen(port, () => {
      console.log(`CareKare API listening on http://localhost:${port}`)
      startSelfPing()
    })
  }).catch(error => { console.error('MongoDB connection failed', error); process.exitCode = 1 })
}
export { app }
