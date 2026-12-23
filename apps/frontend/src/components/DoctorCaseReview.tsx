import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  ArrowRight,
  BadgeCheck,
  Check,
  CheckCircle2,
  ClipboardList,
  Clock,
  ExternalLink,
  FileText,
  FlaskConical,
  History,
  Hospital,
  Pill,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Stethoscope,
  Trash2,
  X,
} from 'lucide-react'
import { api } from '../services/api'

type RiskLevel = 'LOW' | 'MODERATE' | 'POTENTIALLY_URGENT' | 'EMERGENCY'

interface DiagnosisItem {
  name: string
  code?: string
  confirmed?: boolean
}

interface PrescriptionItem {
  medicineName: string
  strength: string
  dose: string
  frequency: string
  route: string
  duration: string
  instructions: string
}

interface InvestigationItem {
  name: string
  indication: string
  instructions: string
}

interface FollowUpState {
  timeframe: 'None' | '3 Days' | '1 Week' | '2 Weeks' | '1 Month' | 'Custom'
  customDate: string
  instructions: string
}

interface QueueCaseItem {
  id: string
  complaint?: string
  status?: string
  riskLevel?: RiskLevel
  createdAt?: string
  patient?: { id?: string; name?: string; abhaId?: string } | null
  department?: { id?: string; name?: string } | null
  hospital?: { id?: string; name?: string } | null
  aiFindings?: { recommendedDepartment?: string; symptoms?: string[]; duration?: string | null }
  documentsCount?: number
  pendingDocumentsCount?: number
  latestConsultationStatus?: string | null
}

interface FullCaseDetail extends QueueCaseItem {
  aiFindings?: {
    symptoms?: string[]
    location?: string | null
    duration?: string | null
    onset?: string | null
    severity?: string | null
    clinicalContext?: string
    recommendedDepartment?: string
    uncertainties?: string[]
    confidence?: number
  }
  riskDetails?: { level?: RiskLevel; reasons?: string[]; guidance?: string }
  patientContext?: { conditions?: string[]; medications?: string; allergies?: string; additionalNotes?: string }
  responses?: Array<{ questionId?: string; prompt?: string; category?: string; answer: unknown }>
  documents?: Array<Record<string, unknown>>
  patientDocuments?: Array<Record<string, unknown>>
  consultations?: Array<Record<string, unknown>>
  history?: {
    priorCases?: Array<Record<string, unknown>>
    priorConsultations?: Array<Record<string, unknown>>
  }
  careActivity?: {
    appointments?: Array<Record<string, unknown>>
    queues?: Array<Record<string, unknown>>
    registrations?: Array<Record<string, unknown>>
  }
}

const DIAGNOSIS_SUGGESTIONS: Record<string, string[]> = {
  Gastroenterology: ['Acute gastritis', 'GERD', 'Functional dyspepsia', 'Acute gastroenteritis', 'IBS'],
  Cardiology: ['Non-specific chest pain', 'Stable angina evaluation', 'Palpitations / arrhythmia workup', 'Hypertension'],
  Pulmonology: ['Acute bronchitis', 'Upper respiratory infection', 'Asthma exacerbation', 'Community-acquired pneumonia'],
  Neurology: ['Tension-type headache', 'Migraine without aura', 'Benign paroxysmal vertigo', 'Peripheral neuropathy'],
  Orthopedics: ['Lumbar muscle strain', 'Osteoarthritis flare', 'Soft tissue sprain', 'Cervical spondylosis'],
  Dermatology: ['Contact dermatitis', 'Urticaria', 'Atopic eczema', 'Tinea corporis'],
  ENT: ['Acute pharyngitis', 'Acute sinusitis', 'Otitis media', 'Allergic rhinitis'],
  'General Medicine': ['Viral febrile illness', 'Seasonal upper respiratory illness', 'Fatigue / anemia workup', 'Uncomplicated UTI'],
}

const COMMON_INVESTIGATIONS = [
  'CBC',
  'LFT',
  'RFT / Creatinine',
  'Lipid Profile',
  'HbA1c',
  'ECG',
  'Chest X-Ray',
  'Ultrasound Abdomen',
  'Urine R/M',
  'CRP / ESR',
]

const EMPTY_MED: PrescriptionItem = {
  medicineName: '',
  strength: '',
  dose: '1 tablet',
  frequency: 'Once daily',
  route: 'Oral',
  duration: '5 days',
  instructions: 'After meals',
}

function riskLabel(level?: RiskLevel | string): string {
  switch (level) {
    case 'EMERGENCY':
      return 'Emergency'
    case 'POTENTIALLY_URGENT':
      return 'Urgent'
    case 'MODERATE':
      return 'Moderate'
    default:
      return 'Low'
  }
}

function riskClass(level?: RiskLevel | string): string {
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

function statusBadgeText(status?: string): string {
  switch (status) {
    case 'READY_FOR_CONSULTATION':
      return 'Ready'
    case 'CONSULTATION_IN_PROGRESS':
      return 'In progress'
    case 'CONSULTATION_COMPLETED':
      return 'Completed'
    case 'AI_ASSESSMENT_COMPLETE':
      return 'AI assessed'
    default:
      return String(status ?? 'Pending').replaceAll('_', ' ')
  }
}

function formatResp(ans: unknown): string {
  if (Array.isArray(ans)) return ans.join(', ')
  if (ans && typeof ans === 'object') {
    const obj = ans as Record<string, unknown>
    if (obj.value !== undefined) return String(obj.value)
    return Object.entries(obj).map(([k, v]) => `${k}: ${String(v)}`).join(', ')
  }
  if (typeof ans === 'number') return `${ans}/100`
  return String(ans ?? '—')
}

function formatTimeAgo(iso?: string): string {
  if (!iso) return ''
  const diffMin = Math.floor((Date.now() - new Date(iso).getTime()) / 60000)
  if (diffMin < 1) return 'Just now'
  if (diffMin < 60) return `${diffMin}m ago`
  const hrs = Math.floor(diffMin / 60)
  if (hrs < 24) return `${hrs}h ago`
  return new Date(iso).toLocaleDateString()
}

export function DoctorCaseReview({ initialCaseId }: { initialCaseId?: string | null }) {
  const [statusFilter, setStatusFilter] = useState<'active' | 'completed' | 'all'>('active')
  const [riskFilter, setRiskFilter] = useState<string>('')
  const [searchQuery, setSearchQuery] = useState('')
  const [queue, setQueue] = useState<QueueCaseItem[]>([])
  const [queueLoading, setQueueLoading] = useState(true)
  const [selectedId, setSelectedId] = useState<string | null>(initialCaseId ?? null)
  const [detail, setDetail] = useState<FullCaseDetail | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [activeTab, setActiveTab] = useState<'summary' | 'qa' | 'history' | 'documents' | 'record'>('summary')
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'warning' | 'error'; text: string } | null>(null)
  const [saving, setSaving] = useState(false)

  // Consultation builder state
  const [draftConsultationId, setDraftConsultationId] = useState<string | null>(null)
  const [assessment, setAssessment] = useState('')
  const [clinicalNotes, setClinicalNotes] = useState('')
  const [diagnoses, setDiagnoses] = useState<DiagnosisItem[]>([])
  const [diagInput, setDiagInput] = useState('')
  const [diagCode, setDiagCode] = useState('')
  const [prescriptions, setPrescriptions] = useState<PrescriptionItem[]>([])
  const [investigations, setInvestigations] = useState<InvestigationItem[]>([])
  const [invInput, setInvInput] = useState('')
  const [treatmentPlan, setTreatmentPlan] = useState('')
  const [followUp, setFollowUp] = useState<FollowUpState>({ timeframe: '1 Week', customDate: '', instructions: '' })

  const loadQueue = useCallback(async (preferredId?: string | null) => {
    setQueueLoading(true)
    try {
      const items = await api.doctorCases({
        status: statusFilter,
        risk: riskFilter || undefined,
        q: searchQuery.trim() || undefined,
      }) as unknown as QueueCaseItem[]
      setQueue(items)
      setSelectedId(current => {
        if (preferredId && items.some(i => i.id === preferredId)) return preferredId
        if (current && items.some(i => i.id === current)) return current
        return items[0]?.id ?? null
      })
    } catch (err) {
      setFeedback({ kind: 'error', text: err instanceof Error ? err.message : 'Unable to load case queue.' })
    } finally {
      setQueueLoading(false)
    }
  }, [statusFilter, riskFilter, searchQuery])

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadQueue(initialCaseId)
    }, 180)
    return () => window.clearTimeout(timer)
  }, [loadQueue, initialCaseId])

  const loadCaseDetail = useCallback(async (id: string) => {
    setDetailLoading(true)
    setFeedback(null)
    try {
      const data = await api.doctorCase(id) as unknown as FullCaseDetail
      setDetail(data)
      setActiveTab('summary')

      // Load latest draft consultation if one exists
      const consults = (data.consultations ?? []) as Array<Record<string, unknown>>
      const existing = consults.find(c => c.status === 'DRAFT') ?? consults[0]
      if (existing && existing.status === 'DRAFT') {
        setDraftConsultationId(String(existing.id))
        setAssessment(String(existing.clinicalAssessment ?? ''))
        setClinicalNotes(String(existing.clinicalNotes ?? ''))
        setDiagnoses(((existing.diagnoses as DiagnosisItem[] | undefined) ?? []).filter(d => d?.name))
        setPrescriptions((existing.prescriptions as PrescriptionItem[] | undefined) ?? [])
        setInvestigations(((existing.investigations as Array<InvestigationItem | string> | undefined) ?? []).map(inv =>
          typeof inv === 'string' ? { name: inv, indication: '', instructions: '' } : inv
        ))
        setTreatmentPlan(String(existing.treatmentPlan ?? ''))
        const fu = existing.followUp as Partial<FollowUpState> | undefined
        setFollowUp({
          timeframe: fu?.timeframe ?? '1 Week',
          customDate: fu?.customDate ?? '',
          instructions: fu?.instructions ?? '',
        })
      } else {
        setDraftConsultationId(null)
        setAssessment('')
        setClinicalNotes('')
        setDiagnoses([])
        setPrescriptions([])
        setInvestigations([])
        setTreatmentPlan('')
        setFollowUp({ timeframe: '1 Week', customDate: '', instructions: '' })
      }
    } catch (err) {
      setFeedback({ kind: 'error', text: err instanceof Error ? err.message : 'Unable to load case details.' })
    } finally {
      setDetailLoading(false)
    }
  }, [])

  useEffect(() => {
    if (selectedId) {
      void loadCaseDetail(selectedId)
    } else {
      setDetail(null)
    }
  }, [selectedId, loadCaseDetail])

  const deptName = detail?.department?.name ?? detail?.aiFindings?.recommendedDepartment ?? 'General Medicine'
  const suggestedDiagnoses = useMemo(() => {
    return DIAGNOSIS_SUGGESTIONS[deptName] ?? DIAGNOSIS_SUGGESTIONS['General Medicine']
  }, [deptName])

  const isCompletedCase = detail?.status === 'CONSULTATION_COMPLETED'
  const completedConsult = (detail?.consultations ?? []).find(c => c.status === 'COMPLETED') as Record<string, unknown> | undefined

  const addDiagnosis = (name: string, code = '') => {
    const trimmed = name.trim()
    if (!trimmed) return
    if (!diagnoses.some(d => d.name.toLowerCase() === trimmed.toLowerCase())) {
      setDiagnoses(prev => [...prev, { name: trimmed, code: code.trim() || undefined, confirmed: false }])
    }
    setDiagInput('')
    setDiagCode('')
  }

  const addMedicine = () => {
    setPrescriptions(prev => [...prev, { ...EMPTY_MED }])
  }

  const updateMedicine = (index: number, field: keyof PrescriptionItem, value: string) => {
    setPrescriptions(prev => prev.map((item, i) => i === index ? { ...item, [field]: value } : item))
  }

  const toggleInvestigationChip = (name: string) => {
    setInvestigations(prev => {
      if (prev.some(i => i.name.toLowerCase() === name.toLowerCase())) {
        return prev.filter(i => i.name.toLowerCase() !== name.toLowerCase())
      }
      return [...prev, { name, indication: '', instructions: '' }]
    })
  }

  const addCustomInvestigation = () => {
    const trimmed = invInput.trim()
    if (!trimmed) return
    if (!investigations.some(i => i.name.toLowerCase() === trimmed.toLowerCase())) {
      setInvestigations(prev => [...prev, { name: trimmed, indication: '', instructions: '' }])
    }
    setInvInput('')
  }

  const saveConsultation = async (status: 'DRAFT' | 'COMPLETED') => {
    if (!detail) return
    if (status === 'COMPLETED' && diagnoses.length === 0) {
      setFeedback({ kind: 'warning', text: 'Please add and confirm at least one diagnosis before completing this consultation.' })
      return
    }
    setSaving(true)
    setFeedback(null)
    try {
      const payload = {
        caseId: detail.id,
        clinicalAssessment: assessment.trim(),
        clinicalNotes: clinicalNotes.trim(),
        diagnoses: diagnoses.map(d => ({ ...d, confirmed: status === 'COMPLETED' })),
        prescriptions: prescriptions.filter(p => p.medicineName.trim()),
        investigations: investigations.filter(i => i.name.trim()),
        treatmentPlan: treatmentPlan.trim(),
        followUp,
        status,
      }
      const saved = draftConsultationId
        ? await api.updateConsultation(draftConsultationId, payload)
        : await api.consultation(payload)

      if (status === 'DRAFT') {
        setDraftConsultationId(String(saved.id))
        setFeedback({ kind: 'success', text: `Draft saved to MongoDB at ${new Date().toLocaleTimeString()}.` })
        await loadQueue(detail.id)
      } else {
        setFeedback({ kind: 'success', text: `Consultation completed for ${detail.patient?.name ?? detail.id} and added to their ABHA-linked record.` })
        setDraftConsultationId(null)
        await loadCaseDetail(detail.id)
        await loadQueue(statusFilter === 'active' ? null : detail.id)
      }
    } catch (err) {
      setFeedback({ kind: 'error', text: err instanceof Error ? err.message : 'Unable to save consultation.' })
    } finally {
      setSaving(false)
    }
  }

  const openOriginalDoc = async (docId: string) => {
    try {
      const url = await api.originalDocumentUrl(docId)
      window.open(url, '_blank', 'noopener,noreferrer')
    } catch (err) {
      setFeedback({ kind: 'error', text: err instanceof Error ? err.message : 'Original document file is unavailable.' })
    }
  }

  const reviewInlineDoc = async (docId: string, action: 'VERIFY' | 'REJECT') => {
    try {
      await api.reviewDocument(docId, action)
      setFeedback({ kind: 'success', text: action === 'VERIFY' ? 'Document verified and added to patient history.' : 'Document rejected.' })
      if (detail?.id) await loadCaseDetail(detail.id)
      await loadQueue(detail?.id)
    } catch (err) {
      setFeedback({ kind: 'error', text: err instanceof Error ? err.message : 'Unable to review document.' })
    }
  }

  const findings = detail?.aiFindings ?? {}
  const ctx = detail?.patientContext ?? {}
  const responses = detail?.responses ?? []
  const caseDocs = detail?.documents ?? []
  const priorDocs = detail?.patientDocuments ?? []
  const priorCases = detail?.history?.priorCases ?? []
  const priorConsults = detail?.history?.priorConsultations ?? []

  return (
    <section className="doctor-case-page doctor-workspace">
      {/* Dynamic Queue Column */}
      <aside className="case-queue-panel">
        <div className="queue-header">
          <div>
            <span className="eyebrow">Live queue</span>
            <h3>Cases ({queue.length})</h3>
          </div>
          <button type="button" className="icon-btn-bordered" title="Refresh queue" onClick={() => void loadQueue(selectedId)}>
            <RefreshCw size={14} className={queueLoading ? 'spin-icon' : ''} />
          </button>
        </div>

        <div className="queue-search">
          <Search size={14} />
          <input
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
            placeholder="Search patient, ABHA, ID..."
          />
          {searchQuery && (
            <button type="button" onClick={() => setSearchQuery('')} aria-label="Clear search"><X size={13} /></button>
          )}
        </div>

        <div className="queue-status-tabs">
          {(['active', 'completed', 'all'] as const).map(tab => (
            <button
              type="button"
              key={tab}
              className={statusFilter === tab ? 'active' : ''}
              onClick={() => setStatusFilter(tab)}
            >
              {tab === 'active' ? 'Active' : tab === 'completed' ? 'Completed' : 'All'}
            </button>
          ))}
        </div>

        <div className="queue-risk-pills">
          {['', 'EMERGENCY', 'POTENTIALLY_URGENT', 'MODERATE', 'LOW'].map(level => (
            <button
              type="button"
              key={level || 'all'}
              className={`risk-filter-pill ${riskFilter === level ? 'active' : ''} ${level ? riskClass(level) : ''}`}
              onClick={() => setRiskFilter(level)}
            >
              {level ? riskLabel(level) : 'All risks'}
            </button>
          ))}
        </div>

        <div className="queue-list">
          {queueLoading && queue.length === 0 && <p className="queue-empty">Loading cases...</p>}
          {!queueLoading && queue.length === 0 && (
            <p className="queue-empty">No cases match the current filters.</p>
          )}
          {queue.map(item => {
            const name = item.patient?.name ?? 'Patient'
            const initials = name.split(' ').map(n => n[0]).join('').slice(0, 2).toUpperCase()
            const isSelected = item.id === selectedId
            return (
              <button
                type="button"
                key={item.id}
                className={`queue-card ${isSelected ? 'selected' : ''} ${riskClass(item.riskLevel)}`}
                onClick={() => setSelectedId(item.id)}
              >
                <div className="queue-card-top">
                  <div className="avatar patient-avatar small-avatar">{initials}</div>
                  <div className="queue-card-title">
                    <strong>{name}</strong>
                    <small>{item.id} · {item.department?.name ?? item.aiFindings?.recommendedDepartment ?? 'General'}</small>
                  </div>
                  <span className={`risk-badge ${riskClass(item.riskLevel)}`}>{riskLabel(item.riskLevel)}</span>
                </div>
                <p className="queue-complaint">{item.complaint ?? 'No complaint recorded'}</p>
                <div className="queue-card-meta">
                  <span><Clock size={11} /> {formatTimeAgo(item.createdAt)}</span>
                  <span className="queue-status-tag">{statusBadgeText(item.status)}</span>
                  {item.latestConsultationStatus === 'DRAFT' && <span className="draft-chip">Draft</span>}
                  {Number(item.pendingDocumentsCount ?? 0) > 0 && (
                    <span className="pending-doc-chip">{item.pendingDocumentsCount} doc</span>
                  )}
                </div>
              </button>
            )
          })}
        </div>
      </aside>

      {/* Main Dynamic Review Workspace */}
      <div className="case-review-main">
        {feedback && (
          <div className={`risk-alert ${feedback.kind === 'success' ? 'low' : feedback.kind === 'error' ? 'emergency' : 'warning'} inline-banner`}>
            {feedback.kind === 'success' ? <CheckCircle2 size={17} /> : <AlertTriangle size={17} />}
            <span>{feedback.text}</span>
            <button type="button" className="banner-close" onClick={() => setFeedback(null)}><X size={14} /></button>
          </div>
        )}

        {detailLoading && !detail && <div className="case-empty-panel"><p>Loading case dossier...</p></div>}

        {!detailLoading && !detail && (
          <div className="case-empty-panel">
            <Stethoscope size={28} />
            <h3>No case selected</h3>
            <p>Choose a patient case from the queue to review their AI summary, history, documents, and record your consultation.</p>
          </div>
        )}

        {detail && (
          <>
            <div className="doctor-case-head review-head-card">
              <div>
                <div className="review-badges-row">
                  <span className="case-id-chip">{detail.id}</span>
                  <span className={`risk-badge ${riskClass(detail.riskLevel)}`}>{riskLabel(detail.riskLevel)} Risk</span>
                  <span className="status-pill amber">{statusBadgeText(detail.status)}</span>
                  {detail.hospital?.name && <span className="meta-pill"><Hospital size={11} /> {detail.hospital.name}</span>}
                </div>
                <h2>{detail.patient?.name ?? 'Patient'}</h2>
                <p>
                  ABHA {detail.patient?.abhaId ?? 'Not linked'} · {deptName} · Submitted {formatTimeAgo(detail.createdAt)}
                </p>
              </div>
              <div className="review-head-actions">
                <button type="button" className="button outline" onClick={() => void loadCaseDetail(detail.id)}>
                  <RefreshCw size={14} /> Refresh
                </button>
              </div>
            </div>

            {(detail.riskLevel === 'EMERGENCY' || detail.riskLevel === 'POTENTIALLY_URGENT') && (
              <div className={detail.riskLevel === 'EMERGENCY' ? 'emergency-box' : 'urgent-escalation-box'} style={{ marginTop: 0, marginBottom: 16 }}>
                <ShieldAlert size={20} />
                <div>
                  <strong>{detail.riskLevel === 'EMERGENCY' ? 'Emergency safety flag triggered' : 'Potentially urgent attention recommended'}</strong>
                  <p>{detail.riskDetails?.guidance ?? 'Review safety signals immediately.'}</p>
                  {detail.riskDetails?.reasons && detail.riskDetails.reasons.length > 0 && (
                    <ul className="reason-list">
                      {detail.riskDetails.reasons.map(r => <li key={r}>{r}</li>)}
                    </ul>
                  )}
                </div>
              </div>
            )}

            <div className="doctor-case-grid">
              {/* LEFT: Patient Evidence & AI Summary */}
              <div className="case-record">
                <div className="record-tabs">
                  <button type="button" className={activeTab === 'summary' ? 'tab-active' : ''} onClick={() => setActiveTab('summary')}>
                    <ClipboardList size={13} /> AI Summary
                  </button>
                  <button type="button" className={activeTab === 'qa' ? 'tab-active' : ''} onClick={() => setActiveTab('qa')}>
                    Q&amp;A ({responses.length})
                  </button>
                  <button type="button" className={activeTab === 'history' ? 'tab-active' : ''} onClick={() => setActiveTab('history')}>
                    <History size={13} /> History ({priorCases.length + priorConsults.length})
                  </button>
                  <button type="button" className={activeTab === 'documents' ? 'tab-active' : ''} onClick={() => setActiveTab('documents')}>
                    <FileText size={13} /> Docs ({caseDocs.length + priorDocs.length})
                  </button>
                  {(detail.consultations?.length ?? 0) > 0 && (
                    <button type="button" className={activeTab === 'record' ? 'tab-active' : ''} onClick={() => setActiveTab('record')}>
                      Consults ({detail.consultations?.length})
                    </button>
                  )}
                </div>

                {activeTab === 'summary' && (
                  <>
                    <div className="record-section">
                      <span className="eyebrow">Patient&apos;s words</span>
                      <blockquote>“{detail.complaint ?? 'No complaint recorded.'}”</blockquote>
                    </div>

                    <div className="record-section">
                      <span className="eyebrow">Structured findings ({Math.round(Number(findings.confidence ?? 0.85) * 100)}% confidence)</span>
                      <div className="finding-grid">
                        <div><span className="mini-label">Symptoms</span><strong>{findings.symptoms?.join(', ') || 'Reported concern'}</strong></div>
                        <div><span className="mini-label">Clinical context / Dept</span><strong>{[findings.clinicalContext, findings.recommendedDepartment].filter(Boolean).join(' · ') || deptName}</strong></div>
                        <div><span className="mini-label">Duration / Onset</span><strong>{[findings.duration, findings.onset].filter(Boolean).join(' · ') || 'Not specified'}</strong></div>
                        <div><span className="mini-label">Location / Severity</span><strong>{[findings.location, findings.severity].filter(Boolean).join(' · ') || 'Not specified'}</strong></div>
                      </div>
                      {findings.uncertainties && findings.uncertainties.length > 0 && (
                        <div className="uncertainty-box">
                          <strong>To clarify during consultation:</strong>
                          <div className="uncertainty-chips">
                            {findings.uncertainties.map(u => <span key={u}>{u}</span>)}
                          </div>
                        </div>
                      )}
                    </div>

                    <div className="record-section">
                      <span className="eyebrow">Patient background</span>
                      <div className="finding-grid">
                        <div><span className="mini-label">Conditions</span><strong>{ctx.conditions?.join(', ') || 'None reported'}</strong></div>
                        <div><span className="mini-label">Current medications</span><strong>{ctx.medications || 'None reported'}</strong></div>
                        <div><span className="mini-label">Known allergies</span><strong>{ctx.allergies || 'Not specified'}</strong></div>
                        <div><span className="mini-label">Additional notes</span><strong>{ctx.additionalNotes || '—'}</strong></div>
                      </div>
                    </div>

                    <div className="record-section">
                      <span className="eyebrow">AI handoff note</span>
                      <p className="record-note">Patient-reported details organized by CareKare AI for clinical review. No diagnosis has been made. Clinical judgment remains solely with the doctor.</p>
                    </div>
                  </>
                )}

                {activeTab === 'qa' && (
                  <div className="record-section">
                    <span className="eyebrow">Adaptive Q&amp;A responses</span>
                    {responses.length === 0 ? (
                      <p className="record-note">No adaptive follow-up responses were submitted for this case.</p>
                    ) : (
                      <div className="doc-qa-stack">
                        {responses.map((entry, idx) => {
                          const isFlagged = Boolean(
                            entry.answer && typeof entry.answer === 'object' &&
                            (entry.answer as Record<string, unknown>).value === 'Yes' &&
                            (entry.answer as Record<string, unknown>).flaggedRisk
                          )
                          return (
                            <div className={`qa-recap-item ${isFlagged ? 'flagged-qa' : ''}`} key={entry.questionId ?? idx}>
                              <small>
                                {entry.category && <span className="q-category" style={{ marginRight: 6 }}>{entry.category}</span>}
                                {entry.prompt ?? entry.questionId ?? `Question ${idx + 1}`}
                              </small>
                              <strong>{formatResp(entry.answer)}</strong>
                            </div>
                          )
                        })}
                      </div>
                    )}
                  </div>
                )}

                {activeTab === 'history' && (
                  <div className="record-section">
                    <span className="eyebrow">Prior ABHA-linked cases ({priorCases.length})</span>
                    {priorCases.length === 0 ? (
                      <p className="record-note">No earlier cases found for this patient.</p>
                    ) : (
                      <div className="history-mini-list">
                        {priorCases.map(pc => (
                          <div className="history-mini-item" key={String(pc.id)}>
                            <div>
                              <strong>{String(pc.complaint ?? pc.id)}</strong>
                              <small>{String(pc.id)} · {statusBadgeText(String(pc.status))} · {formatTimeAgo(String(pc.createdAt ?? ''))}</small>
                            </div>
                            <span className={`risk-badge ${riskClass(String(pc.riskLevel))}`}>{riskLabel(String(pc.riskLevel))}</span>
                          </div>
                        ))}
                      </div>
                    )}

                    <span className="eyebrow" style={{ marginTop: 22 }}>Prior completed consultations ({priorConsults.length})</span>
                    {priorConsults.length === 0 ? (
                      <p className="record-note">No previous completed consultations recorded.</p>
                    ) : (
                      <div className="history-mini-list">
                        {priorConsults.map(pc => {
                          const diags = ((pc.diagnoses as Array<{ name?: string }> | undefined) ?? []).map(d => d.name).filter(Boolean).join(', ')
                          return (
                            <div className="history-mini-item" key={String(pc.id)}>
                              <div>
                                <strong>{diags || 'Consultation'}</strong>
                                <small>{String(pc.clinicalAssessment ?? pc.treatmentPlan ?? '')}</small>
                              </div>
                              <small>{formatTimeAgo(String(pc.completedAt ?? pc.createdAt ?? ''))}</small>
                            </div>
                          )
                        })}
                      </div>
                    )}
                  </div>
                )}

                {activeTab === 'documents' && (
                  <div className="record-section">
                    <span className="eyebrow">Linked case documents ({caseDocs.length})</span>
                    {caseDocs.length === 0 ? (
                      <p className="record-note">No documents uploaded directly for this case.</p>
                    ) : (
                      <div className="history-mini-list">
                        {caseDocs.map(doc => (
                          <div className="doc-mini-card" key={String(doc.id)}>
                            <div className="doc-mini-head">
                              <div>
                                <strong>{String(doc.fileName)}</strong>
                                <small>{String(doc.classification ?? doc.type)} · {String(doc.processingStatus)}</small>
                              </div>
                              <span className={`status-pill ${doc.processingStatus === 'VERIFIED' ? 'green' : 'amber'}`}>{String(doc.processingStatus)}</span>
                            </div>
                            <div className="doc-mini-actions">
                              <button type="button" className="tiny-pill-btn" onClick={() => void openOriginalDoc(String(doc.id))}>
                                <ExternalLink size={11} /> View original
                              </button>
                              {doc.processingStatus === 'REVIEW_REQUIRED' && (
                                <>
                                  <button type="button" className="tiny-pill-btn active" onClick={() => void reviewInlineDoc(String(doc.id), 'VERIFY')}>
                                    <BadgeCheck size={12} /> Verify
                                  </button>
                                  <button type="button" className="tiny-pill-btn danger-outline" onClick={() => void reviewInlineDoc(String(doc.id), 'REJECT')}>
                                    Reject
                                  </button>
                                </>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}

                    {priorDocs.length > 0 && (
                      <>
                        <span className="eyebrow" style={{ marginTop: 22 }}>Other patient history documents ({priorDocs.length})</span>
                        <div className="history-mini-list">
                          {priorDocs.map(doc => (
                            <div className="doc-mini-card" key={String(doc.id)}>
                              <div className="doc-mini-head">
                                <div>
                                  <strong>{String(doc.fileName)}</strong>
                                  <small>{String(doc.type)} · {String(doc.processingStatus)}</small>
                                </div>
                                <button type="button" className="tiny-pill-btn" onClick={() => void openOriginalDoc(String(doc.id))}>
                                  <ExternalLink size={11} /> Open
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      </>
                    )}
                  </div>
                )}

                {activeTab === 'record' && (
                  <div className="record-section">
                    <span className="eyebrow">Consultations for this case</span>
                    {(detail.consultations ?? []).map(c => {
                      const diags = ((c.diagnoses as DiagnosisItem[] | undefined) ?? [])
                      const meds = ((c.prescriptions as PrescriptionItem[] | undefined) ?? [])
                      const invs = ((c.investigations as Array<InvestigationItem | string> | undefined) ?? [])
                      return (
                        <div className="consult-history-card" key={String(c.id)}>
                          <div className="doc-mini-head">
                            <strong>{String(c.status)} Consultation</strong>
                            <small>{formatTimeAgo(String(c.completedAt ?? c.updatedAt ?? c.createdAt ?? ''))}</small>
                          </div>
                          {Boolean(c.clinicalAssessment) && <p className="record-note"><b>Assessment:</b> {String(c.clinicalAssessment)}</p>}
                          {diags.length > 0 && <p className="record-note"><b>Diagnosis:</b> {diags.map(d => d.name).join(', ')}</p>}
                          {meds.length > 0 && <p className="record-note"><b>Prescription:</b> {meds.map(m => `${m.medicineName} ${m.dose ?? ''}`).join(', ')}</p>}
                          {invs.length > 0 && <p className="record-note"><b>Investigations:</b> {invs.map(i => typeof i === 'string' ? i : i.name).join(', ')}</p>}
                          {Boolean(c.treatmentPlan) && <p className="record-note"><b>Plan:</b> {String(c.treatmentPlan)}</p>}
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>

              {/* RIGHT: Doctor Consultation Workbench */}
              <div className="consult-panel">
                <div className="consult-title">
                  <span className="eyebrow">Doctor consultation {draftConsultationId ? '· Draft loaded' : ''}</span>
                  <h3>{isCompletedCase ? 'Consultation completed' : 'Clinical judgment & record'}</h3>
                </div>

                {isCompletedCase && completedConsult ? (
                  <div className="completed-consult-summary">
                    <div className="finalized-box" style={{ marginTop: 0 }}>
                      <CheckCircle2 size={20} />
                      <div>
                        <strong>Consultation finalized</strong>
                        <p>Added to the patient&apos;s ABHA-linked longitudinal medical history.</p>
                      </div>
                    </div>
                    <div className="summary-section-block">
                      <span className="mini-label">Confirmed diagnoses</span>
                      <div className="tag-row" style={{ marginTop: 8 }}>
                        {((completedConsult.diagnoses as DiagnosisItem[] | undefined) ?? []).map((d, i) => (
                          <span key={i}>{d.name}{d.code ? ` (${d.code})` : ''}</span>
                        ))}
                      </div>
                    </div>
                    {Boolean(completedConsult.clinicalAssessment) && (
                      <div className="summary-section-block">
                        <span className="mini-label">Assessment</span>
                        <p className="record-note">{String(completedConsult.clinicalAssessment)}</p>
                      </div>
                    )}
                    {((completedConsult.prescriptions as PrescriptionItem[] | undefined) ?? []).length > 0 && (
                      <div className="summary-section-block">
                        <span className="mini-label">Prescription</span>
                        <ul className="reason-list">
                          {((completedConsult.prescriptions as PrescriptionItem[] | undefined) ?? []).map((m, i) => (
                            <li key={i}><b>{m.medicineName}</b> {m.strength} — {m.dose}, {m.frequency}, {m.duration} ({m.instructions})</li>
                          ))}
                        </ul>
                      </div>
                    )}
                    {Boolean(completedConsult.treatmentPlan) && (
                      <div className="summary-section-block">
                        <span className="mini-label">Treatment plan</span>
                        <p className="record-note">{String(completedConsult.treatmentPlan)}</p>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="consult-form">
                    <label>1. Clinical assessment</label>
                    <textarea
                      value={assessment}
                      onChange={e => setAssessment(e.target.value)}
                      placeholder="Summarize physical findings, differential reasoning, and clinical impression..."
                    />

                    <label>2. Confirmed diagnosis <span className="label-req">* required to complete</span></label>
                    <div className="editable-chips" style={{ marginBottom: 8 }}>
                      {diagnoses.map(d => (
                        <span key={d.name} className="editable-chip">
                          {d.name}{d.code ? ` (${d.code})` : ''}
                          <button type="button" onClick={() => setDiagnoses(prev => prev.filter(item => item.name !== d.name))} aria-label={`Remove ${d.name}`}><X size={12} /></button>
                        </span>
                      ))}
                    </div>
                    <div className="inline-add-row">
                      <input
                        value={diagInput}
                        onChange={e => setDiagInput(e.target.value)}
                        placeholder="Add diagnosis (e.g. Acute gastritis)"
                        onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addDiagnosis(diagInput, diagCode) } }}
                      />
                      <input
                        className="code-input"
                        value={diagCode}
                        onChange={e => setDiagCode(e.target.value)}
                        placeholder="ICD code"
                      />
                      <button type="button" className="button outline" onClick={() => addDiagnosis(diagInput, diagCode)}>
                        <Plus size={14} /> Add
                      </button>
                    </div>
                    <div className="hint-strip" style={{ marginTop: 8 }}>
                      <span>Optional {deptName} suggestions:</span>
                      {suggestedDiagnoses.map(s => (
                        <button type="button" key={s} onClick={() => addDiagnosis(s)}>{s}</button>
                      ))}
                    </div>

                    <label>3. Clinical notes</label>
                    <textarea
                      value={clinicalNotes}
                      onChange={e => setClinicalNotes(e.target.value)}
                      placeholder="Examination notes, patient counseling, or red-flag precautions..."
                      rows={2}
                    />

                    <div className="consult-section-head">
                      <label><Pill size={12} /> 4. Prescription</label>
                      <button type="button" className="tiny-pill-btn" onClick={addMedicine}><Plus size={11} /> Add medicine</button>
                    </div>
                    {prescriptions.map((med, index) => (
                      <div className="med-card" key={index}>
                        <div className="med-card-grid">
                          <input value={med.medicineName} onChange={e => updateMedicine(index, 'medicineName', e.target.value)} placeholder="Medicine name" />
                          <input value={med.strength} onChange={e => updateMedicine(index, 'strength', e.target.value)} placeholder="Strength (e.g. 40 mg)" />
                          <input value={med.dose} onChange={e => updateMedicine(index, 'dose', e.target.value)} placeholder="Dose" />
                          <input value={med.frequency} onChange={e => updateMedicine(index, 'frequency', e.target.value)} placeholder="Frequency" />
                          <input value={med.route} onChange={e => updateMedicine(index, 'route', e.target.value)} placeholder="Route" />
                          <input value={med.duration} onChange={e => updateMedicine(index, 'duration', e.target.value)} placeholder="Duration" />
                        </div>
                        <div className="med-card-bottom">
                          <input value={med.instructions} onChange={e => updateMedicine(index, 'instructions', e.target.value)} placeholder="Instructions (e.g. Before breakfast)" />
                          <button type="button" className="icon-trash-btn" onClick={() => setPrescriptions(prev => prev.filter((_, i) => i !== index))} aria-label="Remove medicine">
                            <Trash2 size={14} />
                          </button>
                        </div>
                      </div>
                    ))}

                    <div className="consult-section-head">
                      <label><FlaskConical size={12} /> 5. Investigations</label>
                    </div>
                    <div className="choice-row" style={{ marginTop: 6 }}>
                      {COMMON_INVESTIGATIONS.map(inv => {
                        const active = investigations.some(i => i.name.toLowerCase() === inv.toLowerCase())
                        return (
                          <button type="button" key={inv} className={active ? 'selected' : ''} onClick={() => toggleInvestigationChip(inv)}>
                            {active && <Check size={11} />} {inv}
                          </button>
                        )
                      })}
                    </div>
                    <div className="inline-add-row" style={{ marginTop: 8 }}>
                      <input
                        value={invInput}
                        onChange={e => setInvInput(e.target.value)}
                        placeholder="Add custom investigation..."
                        onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addCustomInvestigation() } }}
                      />
                      <button type="button" className="button outline" onClick={addCustomInvestigation}><Plus size={14} /> Add</button>
                    </div>

                    <label>6. Treatment plan</label>
                    <textarea
                      value={treatmentPlan}
                      onChange={e => setTreatmentPlan(e.target.value)}
                      placeholder="Lifestyle advice, symptom relief, warning signs to watch for..."
                      rows={2}
                    />

                    <label>7. Follow-up</label>
                    <div className="choice-row" style={{ marginTop: 6 }}>
                      {(['None', '3 Days', '1 Week', '2 Weeks', '1 Month', 'Custom'] as const).map(tf => (
                        <button type="button" key={tf} className={followUp.timeframe === tf ? 'selected' : ''} onClick={() => setFollowUp(prev => ({ ...prev, timeframe: tf }))}>
                          {tf}
                        </button>
                      ))}
                    </div>
                    {followUp.timeframe === 'Custom' && (
                      <input
                        type="date"
                        className="text-input"
                        style={{ marginTop: 8 }}
                        value={followUp.customDate}
                        onChange={e => setFollowUp(prev => ({ ...prev, customDate: e.target.value }))}
                      />
                    )}
                    <input
                      className="text-input"
                      style={{ marginTop: 8 }}
                      value={followUp.instructions}
                      onChange={e => setFollowUp(prev => ({ ...prev, instructions: e.target.value }))}
                      placeholder="Follow-up instructions (optional)"
                    />

                    <div className="consult-actions">
                      <button type="button" className="button outline" disabled={saving} onClick={() => void saveConsultation('DRAFT')}>
                        {saving ? 'Saving...' : draftConsultationId ? 'Update draft' : 'Save draft'}
                      </button>
                      <button type="button" className="button dark-button" disabled={saving} onClick={() => void saveConsultation('COMPLETED')}>
                        Complete consultation <Check size={16} />
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </>
        )}
      </div>
    </section>
  )
}
