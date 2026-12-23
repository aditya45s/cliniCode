export type RiskLevel = 'LOW' | 'MODERATE' | 'POTENTIALLY_URGENT' | 'EMERGENCY'

export interface StructuredFindings {
  symptoms: string[]
  location: string | null
  duration: string | null
  severity: string | null
  onset: string | null
  associatedSymptoms: string[]
  relevantHistory: string[]
  medications: string[]
  allergies: string[]
  clinicalContext: string
  recommendedDepartment: string
  uncertainties: string[]
  confidence: number
}

export interface RiskEvaluation {
  level: RiskLevel
  action: 'SEEK_EMERGENCY_CARE' | 'PROMPT_CLINICAL_ATTENTION' | 'ROUTINE_CARE_WITH_WARNING' | 'ROUTINE_CARE'
  reasons: string[]
  guidance: string
  emergency: boolean
  matchedRules: string[]
}

export interface AdaptiveQuestion {
  id: string
  category: 'Symptom Details' | 'Timeline & Triggers' | 'Safety Check' | 'Severity'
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

export interface PatientContextInput {
  conditions?: string[]
  medications?: string
  allergies?: string
  additionalNotes?: string
}

export interface CaseResponseEntry {
  questionId?: string
  prompt?: string
  category?: string
  answer: unknown
  createdAt?: Date | string
}

const SYMPTOM_CATALOG: Array<{
  label: string
  pattern: RegExp
  department: string
  context: string
  location?: string
  weight?: number
}> = [
  { label: 'chest pain', pattern: /\b(chest pain|chest discomfort|chest tightness|chest pressure|tight chest|heavy chest|angina)\b/i, department: 'Cardiology', context: 'Cardiopulmonary', location: 'chest', weight: 3 },
  { label: 'palpitations', pattern: /\b(palpitations?|racing heart|heart racing|fast heartbeat|irregular heartbeat|heart pounding|fluttering heart)\b/i, department: 'Cardiology', context: 'Cardiopulmonary', location: 'chest', weight: 2 },
  { label: 'shortness of breath', pattern: /\b(shortness of breath|short of breath|difficulty breathing|trouble breathing|can'?t breathe|breathless|dyspnea|gasping)\b/i, department: 'Pulmonology', context: 'Respiratory', location: 'chest', weight: 3 },
  { label: 'leg swelling', pattern: /\b(swollen legs?|leg swelling|ankle swelling|swollen ankles?|swollen feet)\b/i, department: 'Cardiology', context: 'Cardiopulmonary', location: 'legs', weight: 2 },
  { label: 'fainting', pattern: /\b(fainted|fainting|passed out|blacked out|syncope|unconscious)\b/i, department: 'Cardiology', context: 'Cardiopulmonary', weight: 3 },

  { label: 'stomach pain', pattern: /\b(stomach pain|stomach ache|stomachache|stomach cramps?|stomach discomfort|abdominal pain|abdomen pain|belly pain|tummy pain|stomach|abdomen|abdominal)\b/i, department: 'Gastroenterology', context: 'Gastrointestinal', location: 'abdomen', weight: 2 },
  { label: 'nausea', pattern: /\b(nausea|nauseous|queasy|feel like vomiting|urge to vomit)\b/i, department: 'Gastroenterology', context: 'Gastrointestinal', location: 'abdomen', weight: 2 },
  { label: 'vomiting', pattern: /\b(vomit|vomiting|threw up|throwing up|puking)\b/i, department: 'Gastroenterology', context: 'Gastrointestinal', location: 'abdomen', weight: 2 },
  { label: 'diarrhea', pattern: /\b(diarrhea|diarrhoea|loose motions?|loose stools?|watery stools?)\b/i, department: 'Gastroenterology', context: 'Gastrointestinal', location: 'abdomen', weight: 2 },
  { label: 'constipation', pattern: /\b(constipat(?:ed|ion)|hard stools?|unable to pass stool)\b/i, department: 'Gastroenterology', context: 'Gastrointestinal', location: 'abdomen', weight: 2 },
  { label: 'acid reflux', pattern: /\b(acid reflux|heartburn|acidity|indigestion|gerd|sour taste|burning stomach)\b/i, department: 'Gastroenterology', context: 'Gastrointestinal', location: 'upper abdomen', weight: 2 },
  { label: 'bloating', pattern: /\b(bloating|bloated|gas pain|abdominal gas|gassy)\b/i, department: 'Gastroenterology', context: 'Gastrointestinal', location: 'abdomen', weight: 1 },
  { label: 'loss of appetite', pattern: /\b(loss of appetite|no appetite|not hungry|poor appetite)\b/i, department: 'Gastroenterology', context: 'Gastrointestinal', weight: 1 },

  { label: 'cough', pattern: /\b(cough|coughing|dry cough|wet cough|persistent cough)\b/i, department: 'Pulmonology', context: 'Respiratory', location: 'chest / throat', weight: 2 },
  { label: 'wheezing', pattern: /\b(wheez(?:e|ing)|whistling breath|asthma flare)\b/i, department: 'Pulmonology', context: 'Respiratory', location: 'chest', weight: 2 },
  { label: 'congestion', pattern: /\b(congestion|stuffy nose|blocked nose|runny nose|cold)\b/i, department: 'ENT', context: 'Ear, Nose & Throat', location: 'sinuses / nose', weight: 1 },

  { label: 'sore throat', pattern: /\b(sore throat|throat pain|scratchy throat|pain swallowing|tonsil)\b/i, department: 'ENT', context: 'Ear, Nose & Throat', location: 'throat', weight: 2 },
  { label: 'ear pain', pattern: /\b(ear pain|earache|ear ache|ringing in ear|tinnitus|ear discharge|blocked ear)\b/i, department: 'ENT', context: 'Ear, Nose & Throat', location: 'ear', weight: 2 },
  { label: 'sinus pain', pattern: /\b(sinus pain|sinus pressure|sinusitis|facial pressure)\b/i, department: 'ENT', context: 'Ear, Nose & Throat', location: 'sinuses', weight: 2 },

  { label: 'headache', pattern: /\b(headache|head ache|migraine|throbbing head|pounding head|head pain)\b/i, department: 'Neurology', context: 'Neurological', location: 'head', weight: 2 },
  { label: 'dizziness', pattern: /\b(dizz(?:y|iness)|lightheaded|light-headed|vertigo|room spinning|unsteady)\b/i, department: 'Neurology', context: 'Neurological', location: 'head', weight: 2 },
  { label: 'numbness or tingling', pattern: /\b(numb(?:ness)?|tingl(?:e|ing)|pins and needles|loss of sensation)\b/i, department: 'Neurology', context: 'Neurological', weight: 2 },
  { label: 'vision changes', pattern: /\b(blurry vision|blurred vision|double vision|vision loss|spots in vision)\b/i, department: 'Neurology', context: 'Neurological', location: 'eyes', weight: 2 },
  { label: 'weakness', pattern: /\b(one[- ]sided weakness|arm weakness|leg weakness|slurred speech|confusion|disoriented)\b/i, department: 'Neurology', context: 'Neurological', weight: 3 },

  { label: 'back pain', pattern: /\b(back pain|backache|lower back pain|upper back pain|spine pain|slip disc)\b/i, department: 'Orthopedics', context: 'Musculoskeletal', location: 'back', weight: 2 },
  { label: 'joint pain', pattern: /\b(joint pain|knee pain|shoulder pain|elbow pain|wrist pain|ankle pain|hip pain|arthritis|neck pain)\b/i, department: 'Orthopedics', context: 'Musculoskeletal', location: 'joints', weight: 2 },
  { label: 'injury or sprain', pattern: /\b(sprain(?:ed)?|fracture|twisted ankle|fall|fell down|muscle strain|swollen joint|stiff neck)\b/i, department: 'Orthopedics', context: 'Musculoskeletal', weight: 2 },

  { label: 'skin rash', pattern: /\b(rash|rashes|skin breakout|red spots|eczema|psoriasis)\b/i, department: 'Dermatology', context: 'Dermatological', location: 'skin', weight: 2 },
  { label: 'itching or hives', pattern: /\b(itch(?:y|ing)|hives|welts|skin irritation|allergic rash)\b/i, department: 'Dermatology', context: 'Dermatological', location: 'skin', weight: 2 },
  { label: 'blisters or skin lesion', pattern: /\b(blisters?|boil|skin infection|acne|skin lesion|peeling skin|mole)\b/i, department: 'Dermatology', context: 'Dermatological', location: 'skin', weight: 2 },

  { label: 'fever', pattern: /\b(fever|feverish|high temperature|temp(?:erature)?|pyrexia)\b/i, department: 'General Medicine', context: 'General Medicine', weight: 2 },
  { label: 'chills', pattern: /\b(chills|shivering|rigors)\b/i, department: 'General Medicine', context: 'General Medicine', weight: 1 },
  { label: 'fatigue', pattern: /\b(fatigue|tiredness|exhaust(?:ed|ion)|very tired|low energy|weak)\b/i, department: 'General Medicine', context: 'General Medicine', weight: 1 },
  { label: 'body aches', pattern: /\b(body aches?|body pain|muscle aches?|flu|viral)\b/i, department: 'General Medicine', context: 'General Medicine', weight: 1 },
  { label: 'burning urination', pattern: /\b(burning urination|painful urination|uti|frequent urination|urine infection)\b/i, department: 'General Medicine', context: 'General Medicine', location: 'urinary tract', weight: 2 },
]

const HISTORY_KEYWORDS: Array<[string, RegExp]> = [
  ['Diabetes', /\b(diabet(?:es|ic)|high blood sugar)\b/i],
  ['Hypertension', /\b(hypertension|high bp|high blood pressure)\b/i],
  ['Asthma', /\b(asthma)\b/i],
  ['Thyroid condition', /\b(thyroid|hypothyroid|hyperthyroid)\b/i],
  ['Heart condition', /\b(heart disease|cardiac|previous heart attack|stent)\b/i],
  ['Kidney condition', /\b(kidney disease|kidney stone|renal)\b/i],
  ['Pregnancy', /\b(pregnant|pregnancy)\b/i],
  ['Previous surgery', /\b(surgery|operation|operated)\b/i],
]

const WORD_NUMBERS: Record<string, string> = {
  one: '1', two: '2', three: '3', four: '4', five: '5',
  six: '6', seven: '7', eight: '8', nine: '9', ten: '10',
  a: '1', an: '1', couple: '2', few: 'a few',
}

function extractDuration(text: string): string | null {
  const numMatch = text.match(/\b(\d+|one|two|three|four|five|six|seven|eight|nine|ten|a|an|couple(?:\s+of)?|few)\s*(hours?|hrs?|days?|weeks?|wks?|months?|mos?|years?|yrs?)\b/i)
  if (numMatch) {
    const rawNum = numMatch[1].toLowerCase().replace(/\s+of$/, '')
    const mapped = WORD_NUMBERS[rawNum] ?? rawNum
    return `${mapped} ${numMatch[2].toLowerCase()}`
  }
  const sinceMatch = text.match(/\bsince\s+(yesterday|today|this morning|last night|monday|tuesday|wednesday|thursday|friday|saturday|sunday|last week|last month)\b/i)
  if (sinceMatch) return `since ${sinceMatch[1].toLowerCase()}`
  if (/\byesterday\b/i.test(text)) return 'since yesterday'
  if (/\bthis morning\b/i.test(text)) return 'since this morning'
  if (/\blast night\b/i.test(text)) return 'since last night'
  if (/\btoday\b/i.test(text)) return 'started today'
  return null
}

function extractOnset(text: string, duration: string | null): string | null {
  if (/\b(sudden(?:ly)?|all of a sudden|abrupt(?:ly)?|out of nowhere)\b/i.test(text)) return 'sudden'
  if (/\b(gradual(?:ly)?|slowly|getting worse|progressively)\b/i.test(text)) return 'gradual'
  if (/\b(recurring|comes and goes|intermittent|keeps coming back|again)\b/i.test(text)) return 'recurring'
  if (/\b(months?|years?|chronic|long time)\b/i.test(duration ?? '')) return 'chronic'
  if (duration) return 'recent'
  return null
}

function extractSeverity(text: string): string | null {
  if (/\b(unbearable|excruciating|worst ever|extreme|10\/10|9\/10|severe(?:ly)?|intense)\b/i.test(text)) return 'severe'
  if (/\b(moderate|pretty bad|noticeable|uncomfortable|5\/10|6\/10|7\/10)\b/i.test(text)) return 'moderate'
  if (/\b(mild|slight(?:ly)?|minor|a little|light)\b/i.test(text)) return 'mild'
  return null
}

function extractLocation(text: string, matchedLocations: string[]): string | null {
  if (/\blower right\b/i.test(text)) return 'lower right abdomen'
  if (/\blower left\b/i.test(text)) return 'lower left abdomen'
  if (/\bupper abdomen|upper stomach|epigastric\b/i.test(text)) return 'upper abdomen'
  if (/\blower back\b/i.test(text)) return 'lower back'
  if (/\bleft side of chest|left chest\b/i.test(text)) return 'left chest'
  if (/\bleft knee\b/i.test(text)) return 'left knee'
  if (/\bright knee\b/i.test(text)) return 'right knee'
  if (/\bshoulder\b/i.test(text)) return 'shoulder'
  if (/\bneck\b/i.test(text)) return 'neck'
  return matchedLocations[0] ?? null
}

export function extractStructuredFindings(complaint: string, patientContext?: PatientContextInput): StructuredFindings {
  const text = complaint.toLowerCase()
  const matched = SYMPTOM_CATALOG.filter(entry => entry.pattern.test(text))
  const symptoms = Array.from(new Set(matched.map(entry => entry.label)))
  const matchedLocations = matched.map(entry => entry.location).filter((loc): loc is string => Boolean(loc))

  const deptScores = new Map<string, { score: number; context: string }>()
  for (const entry of matched) {
    const existing = deptScores.get(entry.department) ?? { score: 0, context: entry.context }
    existing.score += entry.weight ?? 1
    deptScores.set(entry.department, existing)
  }

  let recommendedDepartment = 'General Medicine'
  let clinicalContext = 'General Medicine'
  let topScore = 0
  for (const [dept, info] of deptScores.entries()) {
    if (info.score > topScore) {
      topScore = info.score
      recommendedDepartment = dept
      clinicalContext = info.context
    }
  }

  const duration = extractDuration(text)
  const severity = extractSeverity(text)
  const onset = extractOnset(text, duration)
  const location = extractLocation(text, matchedLocations)

  const relevantHistory = Array.from(new Set([
    ...HISTORY_KEYWORDS.filter(([, re]) => re.test(text)).map(([label]) => label),
    ...(patientContext?.conditions ?? []).filter(c => c && c.toLowerCase() !== 'none'),
  ]))

  const medsFromText = text.match(/(?:taking|on)\s+([a-z0-9\s-]{3,40}?)(?:\.|,|and|$)/i)?.[1]?.trim()
  const medications = Array.from(new Set([
    ...(medsFromText && !/^(the|a|an|my|medication|medicine)$/i.test(medsFromText) ? [medsFromText] : []),
    ...(patientContext?.medications ? patientContext.medications.split(',').map(m => m.trim()).filter(Boolean) : []),
  ]))

  const allergyFromText = text.match(/allergic to\s+([a-z0-9\s-]{2,30}?)(?:\.|,|and|$)/i)?.[1]?.trim()
  const allergies = Array.from(new Set([
    ...(allergyFromText ? [allergyFromText] : []),
    ...(patientContext?.allergies ? patientContext.allergies.split(',').map(a => a.trim()).filter(Boolean) : []),
  ]))

  const uncertainties: string[] = []
  if (!symptoms.length) uncertainties.push('Specific symptom details need clarification')
  if (!duration) uncertainties.push('Duration of symptoms not yet specified')
  if (!severity) uncertainties.push('Symptom severity not yet rated')
  if (!location && recommendedDepartment !== 'General Medicine') uncertainties.push('Exact body location could be clarified')
  if (!medications.length) uncertainties.push('Current medications not yet provided')
  if (!allergies.length) uncertainties.push('Allergy status not yet confirmed')

  const confidenceRaw =
    0.58 +
    Math.min(symptoms.length * 0.08, 0.22) +
    (duration ? 0.06 : 0) +
    (location ? 0.04 : 0) +
    (severity ? 0.03 : 0) +
    (onset ? 0.03 : 0) -
    (symptoms.length === 0 ? 0.1 : 0)
  const confidence = Number(Math.min(0.96, Math.max(0.45, confidenceRaw)).toFixed(2))

  const finalSymptoms = symptoms.length ? symptoms : ['reported concern']
  const associatedSymptoms = finalSymptoms.length > 1 ? finalSymptoms.slice(1) : []

  return {
    symptoms: finalSymptoms,
    location,
    duration,
    severity,
    onset,
    associatedSymptoms,
    relevantHistory,
    medications,
    allergies,
    clinicalContext,
    recommendedDepartment,
    uncertainties,
    confidence,
  }
}

export function evaluateRisk(
  complaint: string,
  responses: CaseResponseEntry[] = [],
  patientContext?: PatientContextInput,
): RiskEvaluation {
  const responseTextParts: string[] = []
  let maxSeverityScore = 0
  const flaggedEmergencyReasons: string[] = []
  const flaggedUrgentReasons: string[] = []

  for (const entry of responses) {
    const answer = entry.answer
    if (typeof answer === 'number' && /severity|scale/i.test(String(entry.questionId ?? entry.category ?? ''))) {
      maxSeverityScore = Math.max(maxSeverityScore, answer)
    } else if (answer && typeof answer === 'object' && !Array.isArray(answer)) {
      const obj = answer as Record<string, unknown>
      if (typeof obj.severity === 'number') maxSeverityScore = Math.max(maxSeverityScore, obj.severity)
      if (obj.flaggedRisk === 'EMERGENCY' && obj.value === 'Yes') {
        flaggedEmergencyReasons.push(String(obj.flagReason ?? entry.prompt ?? 'Emergency safety flag confirmed'))
      }
      if (obj.flaggedRisk === 'POTENTIALLY_URGENT' && obj.value === 'Yes') {
        flaggedUrgentReasons.push(String(obj.flagReason ?? entry.prompt ?? 'Urgent safety flag confirmed'))
      }
      responseTextParts.push(JSON.stringify(obj))
    } else if (answer !== undefined && answer !== null) {
      const str = Array.isArray(answer) ? answer.join(' ') : String(answer)
      responseTextParts.push(str)
      if (entry.questionId?.includes('safety_emergency') && /^yes$/i.test(str.trim())) {
        flaggedEmergencyReasons.push(entry.prompt ?? 'Emergency warning sign reported during safety check')
      }
      if (entry.questionId?.includes('safety_urgent') && /^yes$/i.test(str.trim())) {
        flaggedUrgentReasons.push(entry.prompt ?? 'Urgent warning sign reported during safety check')
      }
    }
  }

  const combined = [
    complaint,
    ...responseTextParts,
    patientContext?.additionalNotes ?? '',
  ].join(' ').toLowerCase()

  const emergencyRules: Array<[string, RegExp]> = [
    ['Chest pain or tightness', /\b(chest pain|chest discomfort|chest tightness|chest pressure|crushing chest|angina)\b/i],
    ['Breathing difficulty', /\b(difficulty breathing|shortness of breath|trouble breathing|can'?t breathe|breathless at rest|bluish lips)\b/i],
    ['Loss of consciousness or fainting', /\b(fainted|unconscious|passed out|blacked out|not waking up)\b/i],
    ['Possible stroke warning signs', /\b(stroke|slurred speech|face drooping|weakness on one side|one[- ]sided weakness|sudden confusion)\b/i],
    ['Severe active bleeding', /\b(coughing up blood|heavy bleeding|uncontrolled bleeding|vomiting blood)\b/i],
    ['Anaphylaxis or airway swelling', /\b(facial swelling|lip swelling|throat closing|tongue swelling)\b/i],
    ['Seizure activity', /\b(seizure|convulsion)\b/i],
  ]

  const urgentRules: Array<[string, RegExp]> = [
    ['Severe pain reported', /\b(severe pain|unbearable pain|excruciating pain|worst headache)\b/i],
    ['Persistent vomiting or inability to keep fluids', /\b(persistent vomiting|keep fluids down|continuous vomiting|black stool|blood in stool|blood in vomit)\b/i],
    ['High fever warning', /\b(high fever|103|104|105|fever >101|fever above 101)\b/i],
    ['Blood noticed in symptoms', /\b(blood in|bloody stool|bloody urine|rectal bleeding)\b/i],
    ['Loss of limb function or deformity', /\b(unable to bear weight|visible deformity|loss of sensation)\b/i],
    ['Severe swallowing or neck swelling concern', /\b(unable to swallow|severe neck swelling|drooling)\b/i],
  ]

  const moderateRules: Array<[string, RegExp]> = [
    ['Active pain or physical discomfort', /\b(pain|ache|cramp|burning|throbbing)\b/i],
    ['Digestive distress', /\b(vomit|nausea|diarrhea|diarrhoea)\b/i],
    ['Dizziness or lightheadedness', /\b(dizz|vertigo|lightheaded)\b/i],
    ['Fever or breathing symptom', /\b(fever|wheez|palpitation|racing heart)\b/i],
  ]

  const matchedEmergency = [
    ...flaggedEmergencyReasons,
    ...emergencyRules.filter(([, re]) => re.test(combined)).map(([label]) => label),
  ]

  if (matchedEmergency.length > 0) {
    return {
      level: 'EMERGENCY',
      action: 'SEEK_EMERGENCY_CARE',
      reasons: Array.from(new Set(matchedEmergency)),
      guidance: 'Based on the information provided, this may require immediate medical attention. Please seek emergency medical care right away and do not wait for routine department routing.',
      emergency: true,
      matchedRules: Array.from(new Set(matchedEmergency)),
    }
  }

  const matchedUrgent = [
    ...flaggedUrgentReasons,
    ...urgentRules.filter(([, re]) => re.test(combined)).map(([label]) => label),
  ]
  if (maxSeverityScore >= 85) matchedUrgent.push(`High severity score reported (${maxSeverityScore}/100)`)

  if (matchedUrgent.length > 0) {
    return {
      level: 'POTENTIALLY_URGENT',
      action: 'PROMPT_CLINICAL_ATTENTION',
      reasons: Array.from(new Set(matchedUrgent)),
      guidance: 'Your symptoms may require prompt medical attention. We recommend contacting an appropriate healthcare professional promptly. Changing away from the recommended department requires explicit acknowledgement.',
      emergency: false,
      matchedRules: Array.from(new Set(matchedUrgent)),
    }
  }

  const matchedModerate = moderateRules.filter(([, re]) => re.test(combined)).map(([label]) => label)
  if (maxSeverityScore >= 55 && maxSeverityScore < 85) matchedModerate.push(`Moderate severity score reported (${maxSeverityScore}/100)`)

  if (matchedModerate.length > 0) {
    return {
      level: 'MODERATE',
      action: 'ROUTINE_CARE_WITH_WARNING',
      reasons: Array.from(new Set(matchedModerate)),
      guidance: 'Routine consultation is appropriate for now, with continued monitoring for any worsening or warning signs.',
      emergency: false,
      matchedRules: Array.from(new Set(matchedModerate)),
    }
  }

  return {
    level: 'LOW',
    action: 'ROUTINE_CARE',
    reasons: ['No urgent or emergency warning signals detected from current information'],
    guidance: 'Your concern appears suitable for routine clinical evaluation. Seek prompt care if symptoms suddenly worsen.',
    emergency: false,
    matchedRules: [],
  }
}

export function generateQuestions(findings: StructuredFindings): AdaptiveQuestion[] {
  const dept = findings.recommendedDepartment
  const questions: AdaptiveQuestion[] = []

  if (!findings.duration) {
    questions.push({
      id: 'timeline_duration',
      category: 'Timeline & Triggers',
      prompt: 'How long have you been experiencing these symptoms?',
      type: 'single_choice',
      options: ['Started today', '2–3 days', '4–7 days', '1–4 weeks', 'Over a month'],
      required: true,
      priority: 1,
      department: dept,
    })
  }

  if (dept === 'Gastroenterology') {
    questions.push(
      {
        id: 'gi_character',
        category: 'Symptom Details',
        prompt: 'How would you describe the stomach discomfort?',
        type: 'single_choice',
        options: ['Sharp or cramping', 'Dull or aching', 'Burning sensation', 'Bloating or pressure', 'No pain, mostly nausea/bowel changes'],
        required: true,
        priority: 2,
        department: dept,
      },
      {
        id: 'gi_location',
        category: 'Symptom Details',
        prompt: 'Where do you notice it most?',
        type: 'single_choice',
        options: ['Upper abdomen', 'Lower right', 'Lower left', 'Around the navel / all over', 'Not sure'],
        priority: 3,
        department: dept,
      },
      {
        id: 'gi_triggers',
        category: 'Timeline & Triggers',
        prompt: 'When does it feel worse?',
        type: 'single_choice',
        options: ['After eating', 'On an empty stomach', 'After spicy or oily food', 'No clear pattern'],
        priority: 4,
        department: dept,
      },
      {
        id: 'gi_associated',
        category: 'Symptom Details',
        prompt: 'Are you having any of these as well?',
        helper: 'Select all that apply',
        type: 'multi_choice',
        options: ['Nausea', 'Vomiting', 'Diarrhea / loose stools', 'Constipation', 'Loss of appetite', 'Mild fever', 'None of these'],
        priority: 5,
        department: dept,
      },
      {
        id: 'safety_urgent_gi',
        category: 'Safety Check',
        prompt: 'Have you noticed blood in vomit/stool, black tarry stools, or an inability to keep fluids down?',
        helper: 'Safety check — helps ensure timely escalation',
        type: 'boolean_flag',
        options: ['No', 'Yes'],
        required: true,
        priority: 6,
        department: dept,
        flagRisk: 'POTENTIALLY_URGENT',
        flagReason: 'GI bleeding or inability to keep fluids down reported',
      },
    )
  } else if (dept === 'Cardiology') {
    questions.push(
      {
        id: 'cardio_character',
        category: 'Symptom Details',
        prompt: 'How would you describe what you feel in your chest or heartbeat?',
        type: 'single_choice',
        options: ['Pressure, tightness, or heaviness', 'Sharp or stabbing pain', 'Racing or fluttering heartbeat', 'Mild ache or discomfort'],
        required: true,
        priority: 2,
        department: dept,
      },
      {
        id: 'cardio_trigger',
        category: 'Timeline & Triggers',
        prompt: 'When did it happen or get worse?',
        type: 'single_choice',
        options: ['While resting', 'During walking or exertion', 'During stress or anxiety', 'When lying down / sleeping'],
        priority: 3,
        department: dept,
      },
      {
        id: 'cardio_associated',
        category: 'Symptom Details',
        prompt: 'Have you noticed any of these alongside it?',
        type: 'multi_choice',
        options: ['Spreading to arm, jaw, or back', 'Sweating', 'Shortness of breath', 'Dizziness', 'Swelling in ankles', 'None of these'],
        priority: 4,
        department: dept,
      },
      {
        id: 'safety_emergency_cardio',
        category: 'Safety Check',
        prompt: 'Are you having crushing chest pain, fainting, or trouble breathing right now?',
        helper: 'Safety check — triggers immediate emergency guidance if Yes',
        type: 'boolean_flag',
        options: ['No', 'Yes'],
        required: true,
        priority: 5,
        department: dept,
        flagRisk: 'EMERGENCY',
        flagReason: 'Acute cardiac warning sign confirmed during safety screening',
      },
    )
  } else if (dept === 'Pulmonology') {
    questions.push(
      {
        id: 'resp_cough_type',
        category: 'Symptom Details',
        prompt: 'What best describes your cough or breathing symptom?',
        type: 'single_choice',
        options: ['Dry cough', 'Productive cough (with phlegm)', 'Wheezing or whistling sound', 'Shortness of breath without cough'],
        required: true,
        priority: 2,
        department: dept,
      },
      {
        id: 'resp_pattern',
        category: 'Timeline & Triggers',
        prompt: 'How has it been behaving over time?',
        type: 'single_choice',
        options: ['Worse at night or early morning', 'Constant throughout the day', 'Worse after dust/cold/exercise', 'Gradually improving'],
        priority: 3,
        department: dept,
      },
      {
        id: 'resp_associated',
        category: 'Symptom Details',
        prompt: 'Any other symptoms along with this?',
        type: 'multi_choice',
        options: ['Fever or chills', 'Sore throat', 'Runny/blocked nose', 'Chest tightness', 'Body aches', 'None of these'],
        priority: 4,
        department: dept,
      },
      {
        id: 'safety_emergency_resp',
        category: 'Safety Check',
        prompt: 'Are you struggling to breathe at rest, coughing up blood, or noticing bluish lips?',
        type: 'boolean_flag',
        options: ['No', 'Yes'],
        required: true,
        priority: 5,
        department: dept,
        flagRisk: 'EMERGENCY',
        flagReason: 'Severe respiratory distress or hemoptysis reported',
      },
    )
  } else if (dept === 'Neurology') {
    questions.push(
      {
        id: 'neuro_character',
        category: 'Symptom Details',
        prompt: 'How would you describe the main sensation?',
        type: 'single_choice',
        options: ['Throbbing or pulsing pain', 'Dull band-like pressure', 'Spinning or unsteady feeling', 'Tingling or numbness'],
        required: true,
        priority: 2,
        department: dept,
      },
      {
        id: 'neuro_onset',
        category: 'Timeline & Triggers',
        prompt: 'How did it begin?',
        type: 'single_choice',
        options: ['Sudden (within minutes)', 'Gradually over hours', 'Comes and goes over days', 'Triggered by standing up or screen time'],
        priority: 3,
        department: dept,
      },
      {
        id: 'neuro_associated',
        category: 'Symptom Details',
        prompt: 'Are you noticing any of these?',
        type: 'multi_choice',
        options: ['Light or sound sensitivity', 'Nausea or vomiting', 'Blurred vision', 'Neck stiffness', 'Difficulty balancing', 'None of these'],
        priority: 4,
        department: dept,
      },
      {
        id: 'safety_emergency_neuro',
        category: 'Safety Check',
        prompt: 'Do you have sudden weakness on one side, slurred speech, confusion, or the worst headache of your life?',
        type: 'boolean_flag',
        options: ['No', 'Yes'],
        required: true,
        priority: 5,
        department: dept,
        flagRisk: 'EMERGENCY',
        flagReason: 'Acute neurological warning sign confirmed during safety screening',
      },
    )
  } else if (dept === 'Orthopedics') {
    questions.push(
      {
        id: 'ortho_character',
        category: 'Symptom Details',
        prompt: 'What best describes the discomfort?',
        type: 'single_choice',
        options: ['Stiff or aching', 'Sharp pain when moving', 'Swelling or warmth', 'Clicking, locking, or instability'],
        required: true,
        priority: 2,
        department: dept,
      },
      {
        id: 'ortho_injury',
        category: 'Timeline & Triggers',
        prompt: 'Was this linked to a fall, twist, or injury?',
        type: 'single_choice',
        options: ['Yes — sudden injury or fall', 'After exercise or heavy lifting', 'Gradual with no injury', 'Not sure'],
        priority: 3,
        department: dept,
      },
      {
        id: 'ortho_side',
        category: 'Symptom Details',
        prompt: 'Which side or area is most affected?',
        type: 'single_choice',
        options: ['Left side', 'Right side', 'Both sides', 'Center / spine / back'],
        priority: 4,
        department: dept,
      },
      {
        id: 'safety_urgent_ortho',
        category: 'Safety Check',
        prompt: 'Are you unable to bear weight, noticing a visible deformity, or losing feeling in the limb?',
        type: 'boolean_flag',
        options: ['No', 'Yes'],
        required: true,
        priority: 5,
        department: dept,
        flagRisk: 'POTENTIALLY_URGENT',
        flagReason: 'Possible fracture, severe injury, or nerve compression sign reported',
      },
    )
  } else if (dept === 'Dermatology') {
    questions.push(
      {
        id: 'derm_appearance',
        category: 'Symptom Details',
        prompt: 'What does the skin change look like?',
        type: 'single_choice',
        options: ['Red or flat rash', 'Raised bumps or hives', 'Blisters or oozing', 'Dry, scaly, or cracked patch', 'Changed spot or lesion'],
        required: true,
        priority: 2,
        department: dept,
      },
      {
        id: 'derm_spread',
        category: 'Timeline & Triggers',
        prompt: 'Is it changing or spreading?',
        type: 'single_choice',
        options: ['Spreading quickly', 'Mildly itchy but stable', 'Painful, warm, or burning', 'Slowly improving'],
        priority: 3,
        department: dept,
      },
      {
        id: 'derm_exposure',
        category: 'Timeline & Triggers',
        prompt: 'Any possible recent triggers?',
        type: 'multi_choice',
        options: ['New medication or food', 'New soap, detergent, or cosmetic', 'Insect bite / outdoor exposure', 'Heat or sweating', 'None known'],
        priority: 4,
        department: dept,
      },
      {
        id: 'safety_emergency_derm',
        category: 'Safety Check',
        prompt: 'Are you having facial/lip swelling, difficulty breathing, or a rapidly spreading rash with fever?',
        type: 'boolean_flag',
        options: ['No', 'Yes'],
        required: true,
        priority: 5,
        department: dept,
        flagRisk: 'EMERGENCY',
        flagReason: 'Possible severe allergic reaction or systemic skin emergency',
      },
    )
  } else if (dept === 'ENT') {
    questions.push(
      {
        id: 'ent_area',
        category: 'Symptom Details',
        prompt: 'Which area is bothering you the most?',
        type: 'single_choice',
        options: ['Throat', 'Ear', 'Sinuses / nose', 'Voice or neck'],
        required: true,
        priority: 2,
        department: dept,
      },
      {
        id: 'ent_associated',
        category: 'Symptom Details',
        prompt: 'Are you experiencing any of these too?',
        type: 'multi_choice',
        options: ['Fever', 'Pain when swallowing', 'Ear discharge', 'Nasal blockage', 'Reduced hearing', 'None of these'],
        priority: 3,
        department: dept,
      },
      {
        id: 'ent_progression',
        category: 'Timeline & Triggers',
        prompt: 'How are the symptoms changing?',
        type: 'single_choice',
        options: ['Getting worse', 'Staying the same', 'Coming and going', 'Improving'],
        priority: 4,
        department: dept,
      },
      {
        id: 'safety_urgent_ent',
        category: 'Safety Check',
        prompt: 'Are you having trouble breathing, inability to swallow saliva, or severe neck swelling?',
        type: 'boolean_flag',
        options: ['No', 'Yes'],
        required: true,
        priority: 5,
        department: dept,
        flagRisk: 'POTENTIALLY_URGENT',
        flagReason: 'Airway or severe swallowing obstruction sign reported',
      },
    )
  } else {
    questions.push(
      {
        id: 'gen_pattern',
        category: 'Symptom Details',
        prompt: 'How do your symptoms behave through the day?',
        type: 'single_choice',
        options: ['Constant', 'Comes and goes', 'Worse at night', 'Getting steadily worse'],
        required: true,
        priority: 2,
        department: dept,
      },
      {
        id: 'gen_fever',
        category: 'Symptom Details',
        prompt: 'Have you checked your temperature / fever status?',
        type: 'single_choice',
        options: ['No fever', 'Low-grade (99–100.4°F)', 'High fever (>101°F)', 'Not measured'],
        priority: 3,
        department: dept,
      },
      {
        id: 'gen_associated',
        category: 'Symptom Details',
        prompt: 'Have you noticed any of these as well?',
        type: 'multi_choice',
        options: ['Fatigue / low energy', 'Body aches', 'Chills', 'Loss of appetite', 'Dizziness', 'None of these'],
        priority: 4,
        department: dept,
      },
      {
        id: 'safety_urgent_gen',
        category: 'Safety Check',
        prompt: 'Are you having persistent vomiting, confusion, fainting, or difficulty breathing?',
        type: 'boolean_flag',
        options: ['No', 'Yes'],
        required: true,
        priority: 5,
        department: dept,
        flagRisk: 'POTENTIALLY_URGENT',
        flagReason: 'Systemic red flag reported during general safety check',
      },
    )
  }

  questions.push(
    {
      id: 'severity_scale',
      category: 'Severity',
      prompt: 'How severe do your symptoms feel right now?',
      helper: '0 = very mild, 100 = most severe imaginable',
      type: 'scale',
      required: true,
      priority: 10,
      department: dept,
    },
    {
      id: 'extra_detail',
      category: 'Timeline & Triggers',
      prompt: 'Anything else that helps describe this (triggers, relief, or changes)?',
      helper: 'Optional — you can type or use voice input',
      type: 'text',
      required: false,
      priority: 11,
      department: dept,
      allowVoice: true,
    },
  )

  return questions.sort((a, b) => a.priority - b.priority)
}
