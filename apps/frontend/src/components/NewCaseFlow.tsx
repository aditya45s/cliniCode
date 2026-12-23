import { useEffect, useMemo, useState } from 'react'
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronLeft,
  Clock,
  Edit3,
  FileText,
  Hospital,
  Plus,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Stethoscope,
  X,
} from 'lucide-react'
import { api } from '../services/api'
import { VoiceInputButton } from './VoiceInputButton'

export type Risk = 'LOW' | 'MODERATE' | 'POTENTIALLY_URGENT' | 'EMERGENCY'

interface StructuredFindings {
  symptoms?: string[]
  location?: string | null
  duration?: string | null
  severity?: string | null
  onset?: string | null
  associatedSymptoms?: string[]
  relevantHistory?: string[]
  medications?: string[]
  allergies?: string[]
  clinicalContext?: string
  recommendedDepartment?: string
  uncertainties?: string[]
  confidence?: number
}

interface RiskDetails {
  level: Risk
  action?: string
  reasons?: string[]
  guidance?: string
  emergency?: boolean
  matchedRules?: string[]
}

interface AdaptiveQuestion {
  id: string
  category: string
  prompt: string
  helper?: string
  type: 'single_choice' | 'multi_choice' | 'scale' | 'boolean_flag' | 'text'
  options?: string[]
  required?: boolean
  priority: number
  department: string
  flagRisk?: 'EMERGENCY' | 'POTENTIALLY_URGENT'
  flagReason?: string
  allowVoice?: boolean
}

interface CaseRecord {
  id: string
  status?: string
  complaint?: string
  hospitalId?: string
  departmentId?: string
  department?: { id?: string; name?: string } | null
  hospital?: { id?: string; name?: string } | null
  aiFindings?: StructuredFindings
  riskLevel?: Risk
  riskDetails?: RiskDetails
  questions?: AdaptiveQuestion[]
  responses?: Array<{ questionId?: string; prompt?: string; category?: string; answer: unknown }>
  patientContext?: { conditions?: string[]; medications?: string; allergies?: string; additionalNotes?: string }
}

interface ApiError extends Error {
  status?: number
  payload?: Record<string, unknown>
}

const EXAMPLE_COMPLAINTS = [
  { label: 'Stomach pain & nausea', text: 'I have had stomach pain and nausea for three days.' },
  { label: 'Persistent cough', text: 'I have been coughing since Monday and feel mildly feverish.' },
  { label: 'Headache & dizziness', text: 'I have a throbbing headache and feel dizzy since yesterday.' },
  { label: 'Joint / back pain', text: 'I have lower back pain after lifting something heavy two days ago.' },
  { label: 'Skin rash', text: 'I noticed an itchy red skin rash on my arms this morning.' },
  { label: 'Emergency test', text: 'I have chest discomfort and difficulty breathing.' },
]

const DURATION_HINTS = [
  'started today',
  'for 2 days',
  'for 3 days',
  'for 1 week',
  'for 2 weeks',
  'for over a month',
]

const CONDITION_OPTIONS = [
  'Diabetes',
  'Hypertension',
  'Asthma',
  'Thyroid condition',
  'Heart condition',
  'Kidney condition',
  'Previous surgery',
  'None',
]

const STEP_LABELS = ['Your concern', 'Confirm', 'Questions', 'Background', 'Summary']

function riskLabel(level: Risk): string {
  switch (level) {
    case 'EMERGENCY':
      return 'Emergency / High Risk'
    case 'POTENTIALLY_URGENT':
      return 'Potentially Urgent'
    case 'MODERATE':
      return 'Moderate'
    default:
      return 'Low Risk'
  }
}

function riskClass(level: Risk): string {
  switch (level) {
    case 'EMERGENCY':
      return 'emergency'
    case 'POTENTIALLY_URGENT':
      return 'urgent'
    case 'MODERATE':
      return 'warning'
    default:
      return 'low'
  }
}

function formatAnswer(answer: unknown): string {
  if (Array.isArray(answer)) return answer.join(', ')
  if (answer && typeof answer === 'object') {
    const obj = answer as Record<string, unknown>
    if (obj.value !== undefined) return String(obj.value)
    return Object.entries(obj).map(([k, v]) => `${k}: ${String(v)}`).join(', ')
  }
  if (typeof answer === 'number') return `${answer}/100`
  return String(answer ?? '—')
}

export function NewCaseFlow({
  caseStep,
  setCaseStep,
  complaint,
  setComplaint,
  caseId,
  setCaseId,
  risk,
  setRisk,
  onSaved,
  onOpenDocuments,
  onOpenHistory,
}: {
  caseStep: number
  setCaseStep: (n: number) => void
  complaint: string
  setComplaint: (v: string) => void
  caseId?: string
  setCaseId: (id: string) => void
  risk: Risk
  setRisk: (v: Risk) => void
  onSaved: () => void
  onOpenDocuments?: () => void
  onOpenHistory?: () => void
}) {
  const [caseData, setCaseData] = useState<CaseRecord | null>(null)
  const [hospitals, setHospitals] = useState<Array<{ id: string; name: string }>>([])
  const [departments, setDepartments] = useState<Array<{ id: string; name: string; hospitalId?: string }>>([])
  const [doctors, setDoctors] = useState<Array<{ doctorId: string; doctorName: string; specialty: string; department: string; scheduledAt: string; available: boolean }>>([])
  const [selectedHospitalId, setSelectedHospitalId] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  // Voice state for step 1
  const [listening, setListening] = useState(false)
  const [interim, setInterim] = useState('')
  const [voiceError, setVoiceError] = useState('')

  // Step 2 inline correction state
  const [editing, setEditing] = useState(false)
  const [editComplaint, setEditComplaint] = useState('')
  const [editSymptoms, setEditSymptoms] = useState<string[]>([])
  const [newSymptom, setNewSymptom] = useState('')
  const [editDuration, setEditDuration] = useState('')
  const [editLocation, setEditLocation] = useState('')
  const [editOnset, setEditOnset] = useState('')

  // Step 3 dynamic answers & safety monitoring
  const [answers, setAnswers] = useState<Record<string, unknown>>({})
  const [urgentAcknowledged, setUrgentAcknowledged] = useState(false)
  const [qInterim, setQInterim] = useState<Record<string, string>>({})
  const [qListening, setQListening] = useState<string | null>(null)
  const [qVoiceError, setQVoiceError] = useState<Record<string, string>>({})

  // Step 4 medical background
  const [conditions, setConditions] = useState<string[]>([])
  const [customCondition, setCustomCondition] = useState('')
  const [medications, setMedications] = useState('')
  const [allergies, setAllergies] = useState('')
  const [noAllergies, setNoAllergies] = useState(false)
  const [additionalNotes, setAdditionalNotes] = useState('')
  const [bgListening, setBgListening] = useState<string | null>(null)
  const [bgInterim, setBgInterim] = useState<Record<string, string>>({})
  const [bgVoiceError, setBgVoiceError] = useState<Record<string, string>>({})

  // Step 5 department override & care actions & completion
  const [selectedDepartmentId, setSelectedDepartmentId] = useState('')
  const [deptMessage, setDeptMessage] = useState('')
  const [deptWarning, setDeptWarning] = useState<{ message: string; targetId: string; level: Risk } | null>(null)
  const [actionResult, setActionResult] = useState<{ type: 'appointment' | 'queue' | 'registration'; message: string; detail?: string } | null>(null)
  const [selectedDoctorId, setSelectedDoctorId] = useState('')
  const [finalized, setFinalized] = useState(false)

  useEffect(() => {
    Promise.all([
      api.hospitals().catch(() => []),
      api.departments().catch(() => []),
      api.appointmentAvailability().catch(() => []),
    ]).then(([hospList, deptList, slotList]) => {
      const h = (hospList as Array<{ id: string; name: string }>) ?? []
      const d = (deptList as Array<{ id: string; name: string; hospitalId?: string }>) ?? []
      const s = (slotList as Array<{ doctorId: string; doctorName: string; specialty: string; department: string; scheduledAt: string; available: boolean }>) ?? []
      setHospitals(h)
      setDepartments(d)
      setDoctors(s)
      if (h[0]?.id && !selectedHospitalId) setSelectedHospitalId(h[0].id)
      if (s[0]?.doctorId && !selectedDoctorId) setSelectedDoctorId(s[0].doctorId)
    })
  }, [])

  const findings = caseData?.aiFindings ?? {}
  const riskDetails: RiskDetails = caseData?.riskDetails ?? { level: risk }
  const questions = caseData?.questions ?? []
  const currentRisk: Risk = (caseData?.riskLevel ?? risk) as Risk
  const isEmergency = currentRisk === 'EMERGENCY'
  const recommendedDeptName = findings.recommendedDepartment ?? caseData?.department?.name ?? 'General Medicine'

  const matchingDepartment = useMemo(() => {
    if (caseData?.departmentId) {
      const byId = departments.find(d => d.id === caseData.departmentId)
      if (byId) return byId
    }
    return departments.find(d => d.name.toLowerCase() === recommendedDeptName.toLowerCase()) ?? departments[0]
  }, [departments, caseData?.departmentId, recommendedDeptName])

  useEffect(() => {
    if (matchingDepartment?.id) {
      setSelectedDepartmentId(matchingDepartment.id)
    }
  }, [matchingDepartment?.id])

  const recommendedDoctors = useMemo(() => {
    const selectedName = departments.find(d => d.id === selectedDepartmentId)?.name ?? recommendedDeptName
    const sorted = [...doctors].sort((a, b) => {
      const aMatch = a.department.toLowerCase() === selectedName.toLowerCase() ? 0 : 1
      const bMatch = b.department.toLowerCase() === selectedName.toLowerCase() ? 0 : 1
      return aMatch - bMatch
    })
    return sorted
  }, [doctors, departments, selectedDepartmentId, recommendedDeptName])

  useEffect(() => {
    if (recommendedDoctors[0]?.doctorId) {
      setSelectedDoctorId(current => recommendedDoctors.some(d => d.doctorId === current) ? current : recommendedDoctors[0].doctorId)
    }
  }, [recommendedDoctors])

  const syncCaseState = (saved: Record<string, unknown>) => {
    const record = saved as unknown as CaseRecord
    setCaseData(record)
    setCaseId(String(record.id))
    const nextRisk = (record.riskLevel ?? record.riskDetails?.level ?? 'LOW') as Risk
    setRisk(nextRisk)
    setEditComplaint(String(record.complaint ?? ''))
    setEditSymptoms(record.aiFindings?.symptoms ?? [])
    setEditDuration(record.aiFindings?.duration ?? '')
    setEditLocation(record.aiFindings?.location ?? '')
    setEditOnset(record.aiFindings?.onset ?? '')
    if (record.departmentId) setSelectedDepartmentId(record.departmentId)
    if (record.hospitalId) setSelectedHospitalId(record.hospitalId)
    // Ensure scale questions have a default value
    const nextAnswers: Record<string, unknown> = { ...answers }
    for (const q of record.questions ?? []) {
      if (q.type === 'scale' && nextAnswers[q.id] === undefined) {
        nextAnswers[q.id] = 35
      }
    }
    setAnswers(nextAnswers)
  }

  const resetCase = () => {
    setCaseData(null)
    setCaseId('')
    setComplaint('')
    setRisk('LOW')
    setAnswers({})
    setUrgentAcknowledged(false)
    setConditions([])
    setMedications('')
    setAllergies('')
    setNoAllergies(false)
    setAdditionalNotes('')
    setDeptMessage('')
    setDeptWarning(null)
    setActionResult(null)
    setFinalized(false)
    setEditing(false)
    setError('')
    setCaseStep(0)
  }

  const appendDurationHint = (hint: string) => {
    const trimmed = complaint.trim()
    if (!trimmed) {
      setComplaint(`I have been feeling unwell ${hint}.`)
      return
    }
    if (trimmed.toLowerCase().includes(hint.toLowerCase())) return
    const cleaned = trimmed.replace(/[.]+$/, '')
    setComplaint(`${cleaned} ${hint}.`)
  }

  // Step 1 -> Step 2
  const analyzeComplaint = async () => {
    if (!complaint.trim()) return
    setBusy(true)
    setError('')
    try {
      const saved = await api.createCase(complaint.trim(), {
        ...(selectedHospitalId ? { hospitalId: selectedHospitalId } : {}),
        entryMode: selectedHospitalId ? 'HOSPITAL_INTEGRATED' : 'STANDALONE',
      })
      syncCaseState(saved)
      setUrgentAcknowledged(false)
      setFinalized(false)
      setEditing(false)
      setCaseStep(1)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to analyze your concern right now.')
    } finally {
      setBusy(false)
    }
  }

  // Step 2 inline edits -> PUT /cases/:id
  const saveCorrections = async () => {
    if (!caseData?.id) return
    setBusy(true)
    setError('')
    try {
      const updated = await api.updateCase(caseData.id, {
        complaint: editComplaint.trim() || complaint.trim(),
        symptoms: editSymptoms.length ? editSymptoms : undefined,
        duration: editDuration.trim() || null,
        location: editLocation.trim() || null,
        onset: editOnset.trim() || null,
      })
      setComplaint(String(updated.complaint ?? editComplaint))
      syncCaseState(updated)
      setEditing(false)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save corrections.')
    } finally {
      setBusy(false)
    }
  }

  const addSymptomChip = () => {
    const trimmed = newSymptom.trim()
    if (!trimmed) return
    if (!editSymptoms.some(s => s.toLowerCase() === trimmed.toLowerCase())) {
      setEditSymptoms(prev => [...prev, trimmed])
    }
    setNewSymptom('')
  }

  // Step 3 real-time safety check when a boolean flag changes
  const setAnswerValue = async (question: AdaptiveQuestion, value: unknown) => {
    setAnswers(prev => ({ ...prev, [question.id]: value }))
    if (question.type === 'boolean_flag' && caseData?.id) {
      try {
        const answerPayload = question.flagRisk
          ? { value, flaggedRisk: question.flagRisk, flagReason: question.flagReason }
          : value
        const res = await api.saveResponse(caseData.id, answerPayload, {
          questionId: question.id,
          prompt: question.prompt,
          category: question.category,
        })
        const nextLevel = (res.riskLevel ?? currentRisk) as Risk
        const nextDetails = res.riskDetails as RiskDetails | undefined
        setRisk(nextLevel)
        setCaseData(prev => prev ? {
          ...prev,
          riskLevel: nextLevel,
          riskDetails: nextDetails ?? prev.riskDetails,
          responses: (res.responses as CaseRecord['responses']) ?? prev.responses,
        } : prev)
        if (nextLevel === 'POTENTIALLY_URGENT') setUrgentAcknowledged(false)
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to evaluate safety check.')
      }
    }
  }

  const toggleMultiOption = (question: AdaptiveQuestion, option: string) => {
    const current = Array.isArray(answers[question.id]) ? (answers[question.id] as string[]) : []
    const isNone = /none/i.test(option)
    let next: string[]
    if (isNone) {
      next = current.includes(option) ? [] : [option]
    } else {
      const withoutNone = current.filter(item => !/none/i.test(item))
      next = withoutNone.includes(option)
        ? withoutNone.filter(item => item !== option)
        : [...withoutNone, option]
    }
    void setAnswerValue(question, next)
  }

  // Step 3 -> Step 4
  const submitResponses = async () => {
    if (!caseData?.id) return
    setBusy(true)
    setError('')
    try {
      const payload = questions
        .filter(q => answers[q.id] !== undefined && answers[q.id] !== '' && !(Array.isArray(answers[q.id]) && (answers[q.id] as unknown[]).length === 0))
        .map(q => ({
          questionId: q.id,
          prompt: q.prompt,
          category: q.category,
          answer: q.type === 'boolean_flag' && q.flagRisk
            ? { value: answers[q.id], flaggedRisk: q.flagRisk, flagReason: q.flagReason }
            : answers[q.id],
        }))
      if (payload.length > 0) {
        const res = await api.saveResponses(caseData.id, payload)
        const nextLevel = (res.riskLevel ?? currentRisk) as Risk
        setRisk(nextLevel)
        setCaseData(prev => prev ? {
          ...prev,
          riskLevel: nextLevel,
          riskDetails: (res.riskDetails as RiskDetails | undefined) ?? prev.riskDetails,
          aiFindings: (res.aiFindings as StructuredFindings | undefined) ?? prev.aiFindings,
          responses: (res.responses as CaseRecord['responses']) ?? prev.responses,
        } : prev)
        if (nextLevel === 'EMERGENCY') {
          setCaseStep(4)
          return
        }
        if (nextLevel === 'POTENTIALLY_URGENT' && !urgentAcknowledged) {
          return
        }
      }
      setCaseStep(3)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save your answers.')
    } finally {
      setBusy(false)
    }
  }

  const acknowledgeUrgentAndContinue = async () => {
    if (!caseData?.id) return
    setBusy(true)
    try {
      await api.assessRisk(caseData.id, true, 'Patient acknowledged potentially urgent guidance and continued case intake')
      setUrgentAcknowledged(true)
      setCaseStep(3)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to record acknowledgement.')
    } finally {
      setBusy(false)
    }
  }

  // Step 4 -> Step 5
  const submitBackground = async () => {
    if (!caseData?.id) return
    setBusy(true)
    setError('')
    try {
      const cleanedConditions = conditions.filter(c => c !== 'None')
      const finalAllergies = noAllergies ? 'No known allergies' : allergies.trim()
      const updated = await api.updateCase(caseData.id, {
        patientContext: {
          conditions: cleanedConditions,
          medications: medications.trim(),
          allergies: finalAllergies,
          additionalNotes: additionalNotes.trim(),
        },
        ...(selectedHospitalId ? { hospitalId: selectedHospitalId } : {}),
      })
      syncCaseState(updated)
      setCaseStep(4)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save medical background.')
    } finally {
      setBusy(false)
    }
  }

  const toggleCondition = (cond: string) => {
    if (cond === 'None') {
      setConditions(prev => prev.includes('None') ? [] : ['None'])
      return
    }
    setConditions(prev => {
      const withoutNone = prev.filter(item => item !== 'None')
      return withoutNone.includes(cond) ? withoutNone.filter(item => item !== cond) : [...withoutNone, cond]
    })
  }

  const addCustomCondition = () => {
    const trimmed = customCondition.trim()
    if (!trimmed) return
    setConditions(prev => Array.from(new Set([...prev.filter(item => item !== 'None'), trimmed])))
    setCustomCondition('')
  }

  // Step 5 department change with risk-aware override rules
  const requestDepartmentChange = async (targetId: string, acknowledged = false) => {
    if (!caseData?.id || !targetId) return
    setDeptMessage('')
    setDeptWarning(null)
    setBusy(true)
    try {
      const updated = await api.changeDepartment(caseData.id, targetId, acknowledged)
      setSelectedDepartmentId(targetId)
      setCaseData(prev => prev ? {
        ...prev,
        departmentId: targetId,
        department: (updated.department as CaseRecord['department']) ?? prev.department,
      } : prev)
      const deptName = departments.find(d => d.id === targetId)?.name ?? 'Selected department'
      setDeptMessage(`Updated to ${deptName}${acknowledged ? ' (override acknowledged)' : ''}.`)
    } catch (err) {
      const apiErr = err as ApiError
      if (apiErr.status === 409 && apiErr.payload?.requiresAcknowledgement) {
        setDeptWarning({
          message: apiErr.message,
          targetId,
          level: (apiErr.payload.riskLevel as Risk) ?? currentRisk,
        })
      } else {
        setDeptMessage(apiErr.message || 'Unable to change department.')
      }
    } finally {
      setBusy(false)
    }
  }

  // Step 5 real care actions
  const runCareAction = async (action: 'appointment' | 'queue' | 'registration') => {
    if (!caseData?.id) return
    setBusy(true)
    setError('')
    try {
      if (action === 'appointment') {
        const doctor = recommendedDoctors.find(d => d.doctorId === selectedDoctorId) ?? recommendedDoctors[0]
        if (!doctor) {
          setError('No appointment slot is currently available.')
          return
        }
        await api.bookAppointment({
          caseId: caseData.id,
          doctorId: doctor.doctorId,
          departmentId: selectedDepartmentId || undefined,
          hospitalId: selectedHospitalId || undefined,
          scheduledAt: doctor.scheduledAt,
        })
        setActionResult({
          type: 'appointment',
          message: `Appointment booked with ${doctor.doctorName}`,
          detail: `${doctor.department} · ${new Date(doctor.scheduledAt).toLocaleString()}`,
        })
      } else if (action === 'queue') {
        const queue = await api.joinQueue({
          caseId: caseData.id,
          departmentId: selectedDepartmentId || undefined,
          hospitalId: selectedHospitalId || undefined,
        })
        setActionResult({
          type: 'queue',
          message: `Joined live queue — Token ${String(queue.token ?? 'Pending')}`,
          detail: `Queue position #${String(queue.position ?? 1)} · Waiting`,
        })
      } else {
        const reg = await api.registerVisit({
          caseId: caseData.id,
          departmentId: selectedDepartmentId || undefined,
          hospitalId: selectedHospitalId || undefined,
        })
        setActionResult({
          type: 'registration',
          message: `Direct registration created — ${String(reg.registrationNumber ?? '')}`,
          detail: 'Ready for front-desk check-in',
        })
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to complete care action.')
    } finally {
      setBusy(false)
    }
  }

  const finalizeSummary = async () => {
    if (!caseData?.id) return
    setBusy(true)
    setError('')
    try {
      const saved = await api.saveSummary(caseData.id)
      setCaseData(prev => prev ? { ...prev, status: String(saved.status ?? 'READY_FOR_CONSULTATION') } : prev)
      setFinalized(true)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to finalize case summary.')
    } finally {
      setBusy(false)
    }
  }

  const activeHospitalName = hospitals.find(h => h.id === selectedHospitalId)?.name ?? caseData?.hospital?.name ?? 'City Care Hospital'
  const activeDepartmentName = departments.find(d => d.id === selectedDepartmentId)?.name ?? recommendedDeptName
  const confidencePct = Math.round(Number(findings.confidence ?? 0.85) * 100)
  const displayStep = Math.min(Math.max(caseStep, 0), 4)

  const unansweredRequired = questions.filter(q => {
    if (!q.required || q.type === 'scale') return false
    const val = answers[q.id]
    if (val === undefined || val === '') return true
    if (Array.isArray(val) && val.length === 0) return true
    return false
  })

  return (
    <div className="case-flow case-flow-wide">
      <div className="case-progress">
        <div className="progress-track">
          <span style={{ width: `${((displayStep + 1) / STEP_LABELS.length) * 100}%` }} />
        </div>
        <div className="progress-labels">
          {STEP_LABELS.map((step, i) => (
            <button
              type="button"
              key={step}
              className={`progress-step-btn ${i <= displayStep ? 'current' : ''} ${i === displayStep ? 'active' : ''}`}
              disabled={i > displayStep || !caseId || finalized}
              onClick={() => { if (i < displayStep && !finalized) setCaseStep(i) }}
            >
              <i>{i < displayStep ? <Check size={10} /> : i + 1}</i>
              <span>{step}</span>
            </button>
          ))}
        </div>
      </div>

      {error && (
        <div className="risk-alert emergency inline-banner" role="alert">
          <AlertTriangle size={17} />
          <span>{error}</span>
          <button type="button" className="banner-close" onClick={() => setError('')} aria-label="Dismiss error"><X size={14} /></button>
        </div>
      )}

      {/* STEP 1: Initial Complaint */}
      {displayStep === 0 && (
        <div className="flow-panel intro-panel">
          <span className="flow-number">01 / 05</span>
          <span className="eyebrow">Start with your own words</span>
          <h2>Tell us what is<br /><em>bothering you.</em></h2>
          <p>Describe your symptoms naturally by typing or speaking. CareKare extracts key clinical details, checks safety signals, and tailors follow-up questions to the right department.</p>

          {hospitals.length > 0 && (
            <div className="hospital-selector-bar">
              <Hospital size={15} />
              <span>Hospital context</span>
              <select
                value={selectedHospitalId}
                onChange={e => setSelectedHospitalId(e.target.value)}
                aria-label="Select hospital"
              >
                {hospitals.map(h => <option key={h.id} value={h.id}>{h.name}</option>)}
              </select>
            </div>
          )}

          <textarea
            className={listening ? 'listening' : ''}
            value={complaint}
            onChange={e => setComplaint(e.target.value)}
            placeholder="For example: I have had upper stomach pain and nausea for three days, worse after eating..."
          />

          {(listening || interim) && (
            <div className="voice-interim" role="status" aria-live="polite">
              <span className="voice-dot" aria-hidden="true" />
              <span>{interim ? `“${interim}”` : 'Listening… speak clearly into your microphone.'}</span>
            </div>
          )}
          {voiceError && (
            <div className="voice-error" role="alert">
              <ShieldCheck size={14} />
              <span>{voiceError}</span>
            </div>
          )}

          <div className="hint-strip">
            <Clock size={13} />
            <span>Add duration:</span>
            {DURATION_HINTS.map(hint => (
              <button type="button" key={hint} onClick={() => appendDurationHint(hint)}>{hint}</button>
            ))}
          </div>

          <div className="example-row">
            <span>Try an example:</span>
            {EXAMPLE_COMPLAINTS.map(ex => (
              <button type="button" key={ex.label} onClick={() => setComplaint(ex.text)}>{ex.label}</button>
            ))}
          </div>

          <div className="flow-footer">
            <VoiceInputButton
              value={complaint}
              onChange={setComplaint}
              onListeningChange={setListening}
              onInterimChange={setInterim}
              onErrorChange={setVoiceError}
              disabled={busy}
            />
            <button className="button primary" disabled={!complaint.trim() || busy} onClick={analyzeComplaint}>
              {busy ? 'Analyzing symptoms...' : 'Analyze & continue'} <ArrowRight size={17} />
            </button>
          </div>
        </div>
      )}

      {/* STEP 2: AI Understanding Confirmation Checkpoint */}
      {displayStep === 1 && caseData && (
        <div className="flow-panel checkpoint">
          <div className="panel-top-row">
            <span className="flow-number">02 / 05</span>
            <span className="case-id-chip">{caseData.id}</span>
          </div>
          <span className="eyebrow">Confirmation checkpoint</span>
          <h2>Here is what we<br /><em>understood.</em></h2>

          {isEmergency && (
            <div className="emergency-box">
              <ShieldAlert size={22} />
              <div>
                <strong>Emergency safety signal detected</strong>
                <p>{riskDetails.guidance ?? 'Based on the information provided, this may require immediate medical attention.'}</p>
                {riskDetails.reasons && riskDetails.reasons.length > 0 && (
                  <ul className="reason-list">
                    {riskDetails.reasons.map(r => <li key={r}>{r}</li>)}
                  </ul>
                )}
              </div>
            </div>
          )}

          {!editing ? (
            <>
              <div className="understood-box">
                <div className="understood-head">
                  <span className="icon-box mint"><Check size={17} /></span>
                  <strong>Structured understanding</strong>
                  <span className={`risk-badge ${riskClass(currentRisk)}`}>{riskLabel(currentRisk)}</span>
                  <span className="confidence">{confidencePct}% confidence</span>
                </div>

                <div className="tag-row">
                  {(findings.symptoms ?? ['reported concern']).map(symptom => (
                    <span key={symptom}>{symptom}</span>
                  ))}
                </div>

                <div className="understood-meta-grid">
                  <div>
                    <small>Recommended department</small>
                    <strong>{recommendedDeptName}</strong>
                  </div>
                  <div>
                    <small>Clinical context</small>
                    <strong>{findings.clinicalContext ?? 'General Medicine'}</strong>
                  </div>
                  <div>
                    <small>Location</small>
                    <strong>{findings.location ?? 'Not specified yet'}</strong>
                  </div>
                  <div>
                    <small>Duration</small>
                    <strong>{findings.duration ?? 'Will ask next'}</strong>
                  </div>
                  <div>
                    <small>Onset</small>
                    <strong>{findings.onset ?? 'Not specified'}</strong>
                  </div>
                  <div>
                    <small>Reported severity</small>
                    <strong>{findings.severity ?? 'Will rate next'}</strong>
                  </div>
                </div>

                <p className="understood-quote">“{caseData.complaint}”</p>
              </div>

              {riskDetails.reasons && riskDetails.reasons.length > 0 && !isEmergency && (
                <div className={`risk-alert ${riskClass(currentRisk)}`} style={{ marginTop: 14 }}>
                  <ShieldCheck size={17} />
                  <div>
                    <strong>Safety engine screening: {riskLabel(currentRisk)}</strong>
                    <span>{riskDetails.reasons.join(' · ')}</span>
                  </div>
                </div>
              )}

              {findings.uncertainties && findings.uncertainties.length > 0 && (
                <div className="uncertainty-box">
                  <strong>Helpful to clarify next:</strong>
                  <div className="uncertainty-chips">
                    {findings.uncertainties.map(u => <span key={u}>{u}</span>)}
                  </div>
                </div>
              )}

              <div className="checkpoint-note">
                <ShieldCheck size={17} />
                <span>This step organizes what you shared. It is not a diagnosis — a qualified doctor will make all clinical decisions.</span>
              </div>

              <div className="flow-footer">
                <button type="button" className="text-button dark" onClick={() => setEditing(true)}>
                  <Edit3 size={15} /> Correct something
                </button>
                {isEmergency ? (
                  <button type="button" className="button danger" onClick={() => setCaseStep(4)}>
                    View emergency guidance <ArrowRight size={17} />
                  </button>
                ) : (
                  <button type="button" className="button primary" onClick={() => setCaseStep(2)}>
                    Yes, that&apos;s correct <ArrowRight size={17} />
                  </button>
                )}
              </div>
            </>
          ) : (
            <div className="edit-checkpoint-box">
              <label>Update your description</label>
              <textarea
                value={editComplaint}
                onChange={e => setEditComplaint(e.target.value)}
                rows={3}
              />

              <label>Symptoms understood (remove or add)</label>
              <div className="editable-chips">
                {editSymptoms.map(sym => (
                  <span key={sym} className="editable-chip">
                    {sym}
                    <button type="button" onClick={() => setEditSymptoms(prev => prev.filter(item => item !== sym))} aria-label={`Remove ${sym}`}><X size={12} /></button>
                  </span>
                ))}
              </div>
              <div className="inline-add-row">
                <input
                  value={newSymptom}
                  onChange={e => setNewSymptom(e.target.value)}
                  placeholder="Add a symptom (e.g. fever, bloating)"
                  onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addSymptomChip() } }}
                />
                <button type="button" className="button outline" onClick={addSymptomChip}><Plus size={15} /> Add</button>
              </div>

              <div className="edit-fields-grid">
                <div>
                  <label>Duration</label>
                  <input value={editDuration} onChange={e => setEditDuration(e.target.value)} placeholder="e.g. 3 days" />
                </div>
                <div>
                  <label>Location</label>
                  <input value={editLocation} onChange={e => setEditLocation(e.target.value)} placeholder="e.g. upper abdomen" />
                </div>
                <div>
                  <label>Onset</label>
                  <select value={editOnset} onChange={e => setEditOnset(e.target.value)}>
                    <option value="">Not sure</option>
                    <option value="sudden">Sudden</option>
                    <option value="gradual">Gradual</option>
                    <option value="recent">Recent</option>
                    <option value="recurring">Recurring</option>
                    <option value="chronic">Chronic</option>
                  </select>
                </div>
              </div>

              <div className="flow-footer">
                <button type="button" className="text-button dark" onClick={() => setEditing(false)}>Cancel</button>
                <button type="button" className="button primary" disabled={busy} onClick={saveCorrections}>
                  {busy ? 'Re-analyzing...' : 'Save corrections'} <Check size={16} />
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* STEP 3: Adaptive Department-Specific Questions */}
      {displayStep === 2 && caseData && (
        <div className="flow-panel questions">
          <div className="panel-top-row">
            <span className="flow-number">03 / 05</span>
            <span className="dept-tailor-badge"><Stethoscope size={13} /> Tailored for {recommendedDeptName}</span>
          </div>
          <span className="eyebrow">Adaptive questioning</span>
          <h2>Help us understand<br /><em>the details.</em></h2>
          <p>These questions were selected based on your {findings.clinicalContext?.toLowerCase() ?? 'clinical'} context. Safety checks run continuously as you answer.</p>

          <div className={`safety-monitor-strip ${riskClass(currentRisk)}`}>
            {currentRisk === 'EMERGENCY' ? <ShieldAlert size={16} /> : <ShieldCheck size={16} />}
            <span><strong>Live safety status: {riskLabel(currentRisk)}</strong> — {riskDetails.reasons?.[0] ?? 'Monitoring responses'}</span>
          </div>

          {questions.map((question, index) => {
            const val = answers[question.id]
            const isSafety = question.category === 'Safety Check'
            return (
              <div className={`question ${isSafety ? 'safety-question' : ''}`} key={question.id}>
                <div className="question-meta">
                  <span className="q-category">{question.category}</span>
                  <span className="q-index">{index + 1} / {questions.length}</span>
                  {question.required && <span className="q-required">Required</span>}
                </div>
                <strong>{question.prompt}</strong>
                {question.helper && <small className="q-helper">{question.helper}</small>}

                {(question.type === 'single_choice' || question.type === 'boolean_flag') && (
                  <div className="choice-row">
                    {(question.options ?? []).map(option => {
                      const selected = val === option
                      const isFlagYes = question.type === 'boolean_flag' && /^yes$/i.test(option)
                      return (
                        <button
                          type="button"
                          key={option}
                          className={`${selected ? 'selected' : ''} ${selected && isFlagYes ? 'flagged-yes' : ''}`}
                          onClick={() => void setAnswerValue(question, option)}
                        >
                          {option}
                        </button>
                      )
                    })}
                  </div>
                )}

                {question.type === 'multi_choice' && (
                  <div className="choice-row">
                    {(question.options ?? []).map(option => {
                      const selectedList = Array.isArray(val) ? (val as string[]) : []
                      const selected = selectedList.includes(option)
                      return (
                        <button
                          type="button"
                          key={option}
                          className={selected ? 'selected' : ''}
                          onClick={() => toggleMultiOption(question, option)}
                        >
                          {selected && <Check size={12} />} {option}
                        </button>
                      )
                    })}
                  </div>
                )}

                {question.type === 'scale' && (() => {
                  const score = typeof val === 'number' ? val : 35
                  const label = score >= 85 ? 'Very severe' : score >= 60 ? 'Moderate–severe' : score >= 35 ? 'Moderate' : 'Mild'
                  return (
                    <div className="scale-block">
                      <div className="scale-head">
                        <span className={`scale-pill ${score >= 85 ? 'emergency' : score >= 60 ? 'urgent' : score >= 35 ? 'warning' : 'low'}`}>
                          {score} / 100 · {label}
                        </span>
                      </div>
                      <input
                        aria-label={question.prompt}
                        type="range"
                        min={0}
                        max={100}
                        value={score}
                        onChange={e => void setAnswerValue(question, Number(e.target.value))}
                      />
                      <div className="severity">
                        <span>Mild (0)</span>
                        <span className="severity-line"><i style={{ width: `${score}%` }} /></span>
                        <span>Severe (100)</span>
                      </div>
                    </div>
                  )
                })()}

                {question.type === 'text' && (
                  <div className="q-text-block">
                    <textarea
                      className={qListening === question.id ? 'listening' : ''}
                      value={typeof val === 'string' ? val : ''}
                      onChange={e => void setAnswerValue(question, e.target.value)}
                      placeholder="Add any extra context that might help your doctor..."
                      rows={2}
                    />
                    {qInterim[question.id] && (
                      <div className="voice-interim" role="status" aria-live="polite">
                        <span className="voice-dot" aria-hidden="true" />
                        <span>“{qInterim[question.id]}”</span>
                      </div>
                    )}
                    {qVoiceError[question.id] && (
                      <div className="voice-error" role="alert"><ShieldCheck size={13} /><span>{qVoiceError[question.id]}</span></div>
                    )}
                    {question.allowVoice && (
                      <div className="q-voice-row">
                        <VoiceInputButton
                          value={typeof val === 'string' ? val : ''}
                          onChange={next => void setAnswerValue(question, next)}
                          onListeningChange={isOn => setQListening(prev => isOn ? question.id : (prev === question.id ? null : prev))}
                          onInterimChange={text => setQInterim(prev => ({ ...prev, [question.id]: text }))}
                          onErrorChange={errText => setQVoiceError(prev => ({ ...prev, [question.id]: errText }))}
                        />
                      </div>
                    )}
                  </div>
                )}
              </div>
            )
          })}

          {currentRisk === 'EMERGENCY' && (
            <div className="emergency-box">
              <Activity size={22} />
              <div>
                <strong>Emergency risk detected — routine routing paused</strong>
                <p>{riskDetails.guidance}</p>
              </div>
            </div>
          )}

          {currentRisk === 'POTENTIALLY_URGENT' && !urgentAcknowledged && (
            <div className="urgent-escalation-box">
              <AlertTriangle size={20} />
              <div>
                <strong>IMPORTANT — Prompt medical attention recommended</strong>
                <p>{riskDetails.guidance}</p>
                {riskDetails.reasons && riskDetails.reasons.length > 0 && (
                  <ul className="reason-list">
                    {riskDetails.reasons.map(r => <li key={r}>{r}</li>)}
                  </ul>
                )}
                <div className="urgent-actions">
                  <button type="button" className="button primary" disabled={busy} onClick={acknowledgeUrgentAndContinue}>
                    I understand and want to continue
                  </button>
                  <button type="button" className="button outline" onClick={() => setCaseStep(4)}>
                    Review care options now
                  </button>
                </div>
              </div>
            </div>
          )}

          {unansweredRequired.length > 0 && (
            <p className="q-missing-note">
              Please answer {unansweredRequired.length} required {unansweredRequired.length === 1 ? 'question' : 'questions'} before continuing.
            </p>
          )}

          <div className="flow-footer">
            <button type="button" className="text-button dark" onClick={() => setCaseStep(1)}>
              <ChevronLeft size={16} /> Back
            </button>
            <button
              type="button"
              className={`button ${currentRisk === 'EMERGENCY' ? 'danger' : 'primary'}`}
              disabled={busy || (currentRisk !== 'EMERGENCY' && unansweredRequired.length > 0)}
              onClick={submitResponses}
            >
              {busy ? 'Saving answers...' : currentRisk === 'EMERGENCY' ? 'View emergency guidance' : 'Continue to background'} <ArrowRight size={17} />
            </button>
          </div>
        </div>
      )}

      {/* STEP 4: Medical Background & Context */}
      {displayStep === 3 && caseData && (
        <div className="flow-panel background-panel">
          <div className="panel-top-row">
            <span className="flow-number">04 / 05</span>
            <span className="case-id-chip">Optional but helpful</span>
          </div>
          <span className="eyebrow">Medical background</span>
          <h2>Any context your doctor<br /><em>should know?</em></h2>
          <p>Sharing existing conditions, medications, or allergies gives your care team a safer starting point before your consultation.</p>

          <div className="question">
            <strong>Past or ongoing medical conditions</strong>
            <div className="choice-row">
              {CONDITION_OPTIONS.map(cond => {
                const selected = conditions.includes(cond)
                return (
                  <button type="button" key={cond} className={selected ? 'selected' : ''} onClick={() => toggleCondition(cond)}>
                    {selected && <Check size={12} />} {cond}
                  </button>
                )
              })}
            </div>
            <div className="inline-add-row" style={{ marginTop: 12 }}>
              <input
                value={customCondition}
                onChange={e => setCustomCondition(e.target.value)}
                placeholder="Add another condition (optional)"
                onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addCustomCondition() } }}
              />
              <button type="button" className="button outline" onClick={addCustomCondition}><Plus size={14} /> Add</button>
            </div>
          </div>

          <div className="question">
            <div className="label-with-action">
              <strong>Current medications</strong>
              <button type="button" className="tiny-pill-btn" onClick={() => setMedications('None')}>None</button>
            </div>
            <input
              className={`text-input ${bgListening === 'meds' ? 'listening' : ''}`}
              value={medications}
              onChange={e => setMedications(e.target.value)}
              placeholder="e.g. Metformin 500mg, Pantoprazole 40mg, or None"
            />
            {bgInterim.meds && <div className="voice-interim"><span className="voice-dot" /><span>“{bgInterim.meds}”</span></div>}
            {bgVoiceError.meds && <div className="voice-error"><ShieldCheck size={13} /><span>{bgVoiceError.meds}</span></div>}
            <div className="q-voice-row">
              <VoiceInputButton
                value={medications}
                onChange={setMedications}
                onListeningChange={on => setBgListening(prev => on ? 'meds' : (prev === 'meds' ? null : prev))}
                onInterimChange={t => setBgInterim(prev => ({ ...prev, meds: t }))}
                onErrorChange={e => setBgVoiceError(prev => ({ ...prev, meds: e }))}
              />
            </div>
          </div>

          <div className="question">
            <div className="label-with-action">
              <strong>Known allergies</strong>
              <button
                type="button"
                className={`tiny-pill-btn ${noAllergies ? 'active' : ''}`}
                onClick={() => { setNoAllergies(prev => !prev); if (!noAllergies) setAllergies('') }}
              >
                {noAllergies ? '✓ No known allergies' : 'No known allergies'}
              </button>
            </div>
            {!noAllergies && (
              <>
                <input
                  className={`text-input ${bgListening === 'allergies' ? 'listening' : ''}`}
                  value={allergies}
                  onChange={e => setAllergies(e.target.value)}
                  placeholder="e.g. Penicillin, peanuts, dust, latex"
                />
                {bgInterim.allergies && <div className="voice-interim"><span className="voice-dot" /><span>“{bgInterim.allergies}”</span></div>}
                {bgVoiceError.allergies && <div className="voice-error"><ShieldCheck size={13} /><span>{bgVoiceError.allergies}</span></div>}
                <div className="q-voice-row">
                  <VoiceInputButton
                    value={allergies}
                    onChange={setAllergies}
                    onListeningChange={on => setBgListening(prev => on ? 'allergies' : (prev === 'allergies' ? null : prev))}
                    onInterimChange={t => setBgInterim(prev => ({ ...prev, allergies: t }))}
                    onErrorChange={e => setBgVoiceError(prev => ({ ...prev, allergies: e }))}
                  />
                </div>
              </>
            )}
          </div>

          <div className="question">
            <strong>Additional notes for the doctor</strong>
            <textarea
              className={bgListening === 'notes' ? 'listening' : ''}
              value={additionalNotes}
              onChange={e => setAdditionalNotes(e.target.value)}
              placeholder="Anything else you'd like to share before your consultation..."
              rows={2}
            />
            {bgInterim.notes && <div className="voice-interim"><span className="voice-dot" /><span>“{bgInterim.notes}”</span></div>}
            {bgVoiceError.notes && <div className="voice-error"><ShieldCheck size={13} /><span>{bgVoiceError.notes}</span></div>}
            <div className="q-voice-row">
              <VoiceInputButton
                value={additionalNotes}
                onChange={setAdditionalNotes}
                onListeningChange={on => setBgListening(prev => on ? 'notes' : (prev === 'notes' ? null : prev))}
                onInterimChange={t => setBgInterim(prev => ({ ...prev, notes: t }))}
                onErrorChange={e => setBgVoiceError(prev => ({ ...prev, notes: e }))}
              />
            </div>
          </div>

          <div className="flow-footer">
            <button type="button" className="text-button dark" onClick={() => setCaseStep(2)}>
              <ChevronLeft size={16} /> Back
            </button>
            <button type="button" className="button primary" disabled={busy} onClick={submitBackground}>
              {busy ? 'Building summary...' : 'Generate case summary'} <ArrowRight size={17} />
            </button>
          </div>
        </div>
      )}

      {/* STEP 5: Detailed Summary, Risk-Aware Routing & Care Actions */}
      {displayStep === 4 && caseData && (
        <div className="flow-panel summary-panel">
          <div className="panel-top-row">
            <span className="flow-number">05 / 05</span>
            <span className="case-id-chip">{caseData.id} · {finalized ? 'Ready for consultation' : 'Draft summary'}</span>
          </div>
          <span className="eyebrow">AI case summary</span>
          <h2>{isEmergency ? <>Please seek emergency<br /><em>care right away.</em></> : finalized ? <>Your case is saved<br /><em>and ready for care.</em></> : <>A clear story for<br /><em>your care team.</em></>}</h2>

          {isEmergency ? (
            <div className="emergency-box">
              <ShieldAlert size={24} />
              <div>
                <strong>SEEK EMERGENCY MEDICAL CARE</strong>
                <p>{riskDetails.guidance ?? 'Based on the information provided, this may require immediate medical attention. Do not proceed with ordinary department routing.'}</p>
                {riskDetails.reasons && riskDetails.reasons.length > 0 && (
                  <ul className="reason-list">
                    {riskDetails.reasons.map(r => <li key={r}>{r}</li>)}
                  </ul>
                )}
              </div>
            </div>
          ) : (
            <>
              <div className={`safety-monitor-strip ${riskClass(currentRisk)}`}>
                <ShieldCheck size={16} />
                <div>
                  <strong>Safety level: {riskLabel(currentRisk)}</strong>
                  <span>{riskDetails.guidance}</span>
                </div>
              </div>

              <div className="summary-grid">
                <div><span>Main concern</span><strong>{caseData.complaint}</strong></div>
                <div><span>Hospital</span><strong>{activeHospitalName}</strong></div>
                <div><span>Symptoms</span><strong>{(findings.symptoms ?? ['reported concern']).join(', ')}</strong></div>
                <div><span>Department</span><strong>{activeDepartmentName}</strong></div>
                <div><span>Duration & onset</span><strong>{[findings.duration, findings.onset].filter(Boolean).join(' · ') || 'Not specified'}</strong></div>
                <div><span>Location & severity</span><strong>{[findings.location, findings.severity].filter(Boolean).join(' · ') || 'Not specified'}</strong></div>
                <div><span>Medical conditions</span><strong>{(caseData.patientContext?.conditions ?? []).join(', ') || 'None reported'}</strong></div>
                <div><span>Medications & allergies</span><strong>{[caseData.patientContext?.medications || 'No meds reported', caseData.patientContext?.allergies || 'Allergies not specified'].join(' · ')}</strong></div>
              </div>

              {caseData.responses && caseData.responses.length > 0 && (
                <div className="summary-section-block">
                  <span className="eyebrow">Your answers ({caseData.responses.length})</span>
                  <div className="qa-recap-list">
                    {caseData.responses.map((entry, idx) => (
                      <div className="qa-recap-item" key={entry.questionId ?? idx}>
                        <small>{entry.prompt ?? entry.category ?? entry.questionId ?? `Question ${idx + 1}`}</small>
                        <strong>{formatAnswer(entry.answer)}</strong>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {caseData.patientContext?.additionalNotes && (
                <div className="summary-section-block">
                  <span className="eyebrow">Additional notes</span>
                  <p className="record-note">{caseData.patientContext.additionalNotes}</p>
                </div>
              )}

              {findings.uncertainties && findings.uncertainties.length > 0 && (
                <div className="uncertainty-box">
                  <strong>Items for your doctor to clarify:</strong>
                  <div className="uncertainty-chips">
                    {findings.uncertainties.map(u => <span key={u}>{u}</span>)}
                  </div>
                </div>
              )}

              {/* Department Override Section */}
              <div className="department-callout">
                <span className="icon-box mint"><Stethoscope size={18} /></span>
                <div>
                  <small>Recommended department: <b>{recommendedDeptName}</b></small>
                  <select
                    value={selectedDepartmentId}
                    onChange={e => setSelectedDepartmentId(e.target.value)}
                    disabled={finalized}
                    aria-label="Choose department"
                  >
                    {departments.map(d => (
                      <option key={d.id} value={d.id}>
                        {d.name}{d.name.toLowerCase() === recommendedDeptName.toLowerCase() ? ' (Recommended)' : ''}
                      </option>
                    ))}
                  </select>
                </div>
                {!finalized && (
                  <button
                    type="button"
                    className="text-button dark"
                    disabled={busy || !selectedDepartmentId || selectedDepartmentId === caseData.departmentId}
                    onClick={() => void requestDepartmentChange(selectedDepartmentId, false)}
                  >
                    Update <ArrowRight size={15} />
                  </button>
                )}
              </div>
              {deptMessage && <p className="muted-small" style={{ marginTop: 8 }}>{deptMessage}</p>}
              {deptWarning && (
                <div className="urgent-escalation-box" style={{ marginTop: 12 }}>
                  <AlertTriangle size={18} />
                  <div>
                    <strong>{deptWarning.level === 'POTENTIALLY_URGENT' ? 'Strong safety warning' : 'Please confirm department change'}</strong>
                    <p>{deptWarning.message}</p>
                    <div className="urgent-actions">
                      <button type="button" className="button primary" disabled={busy} onClick={() => void requestDepartmentChange(deptWarning.targetId, true)}>
                        I acknowledge and switch department
                      </button>
                      <button type="button" className="button outline" onClick={() => { setDeptWarning(null); if (caseData.departmentId) setSelectedDepartmentId(caseData.departmentId) }}>
                        Keep {recommendedDeptName}
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* Care Actions */}
              <div className="care-actions">
                <span className="eyebrow">Care actions at {activeHospitalName}</span>
                {recommendedDoctors.length > 0 && (
                  <div className="doctor-slot-picker">
                    <CalendarDays size={15} />
                    <select value={selectedDoctorId} onChange={e => setSelectedDoctorId(e.target.value)} aria-label="Choose doctor for appointment">
                      {recommendedDoctors.map(doc => (
                        <option key={doc.doctorId} value={doc.doctorId}>
                          {doc.doctorName} · {doc.department} ({new Date(doc.scheduledAt).toLocaleDateString()})
                        </option>
                      ))}
                    </select>
                  </div>
                )}
                <div className="choice-row">
                  <button type="button" disabled={busy} onClick={() => void runCareAction('appointment')}>
                    <CalendarDays size={14} /> Book appointment
                  </button>
                  <button type="button" disabled={busy} onClick={() => void runCareAction('queue')}>
                    <Clock size={14} /> Join queue
                  </button>
                  <button type="button" disabled={busy} onClick={() => void runCareAction('registration')}>
                    <Hospital size={14} /> Direct registration
                  </button>
                </div>
                {actionResult && (
                  <div className="action-confirmation">
                    <CheckCircle2 size={17} />
                    <div>
                      <strong>{actionResult.message}</strong>
                      {actionResult.detail && <small>{actionResult.detail}</small>}
                    </div>
                  </div>
                )}
              </div>

              {finalized && (
                <div className="finalized-box">
                  <CheckCircle2 size={20} />
                  <div>
                    <strong>Case {caseData.id} is ready for doctor review</strong>
                    <p>Your structured summary has been saved to your ABHA-linked medical history.</p>
                    <div className="urgent-actions">
                      {onOpenDocuments && (
                        <button type="button" className="button outline" onClick={onOpenDocuments}>
                          <FileText size={15} /> Upload supporting report
                        </button>
                      )}
                      {onOpenHistory && (
                        <button type="button" className="button outline" onClick={onOpenHistory}>
                          View health history
                        </button>
                      )}
                      <button type="button" className="button primary" onClick={onSaved}>
                        Go to dashboard <ArrowRight size={15} />
                      </button>
                    </div>
                  </div>
                </div>
              )}

              <div className="checkpoint-note">
                <ShieldCheck size={17} />
                <span>CareKare organizes your information ({confidencePct}% extraction confidence). Only a qualified doctor can diagnose or recommend treatment.</span>
              </div>
            </>
          )}

          <div className="flow-footer">
            <div style={{ display: 'flex', gap: 14, alignItems: 'center' }}>
              {!finalized && !isEmergency && (
                <button type="button" className="text-button dark" onClick={() => setCaseStep(3)}>
                  <ChevronLeft size={16} /> Edit background
                </button>
              )}
              <button type="button" className="text-button dark" onClick={resetCase}>
                <RefreshCw size={14} /> Start new case
              </button>
            </div>
            {!isEmergency && !finalized && (
              <button type="button" className="button primary" disabled={busy} onClick={finalizeSummary}>
                {busy ? 'Saving...' : 'Save & finalize case'} <Check size={17} />
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
