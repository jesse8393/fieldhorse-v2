export type QuickGuide = {
  id: string
  recording?: boolean
  title: string
  description: string
  action: string
  href: string
  steps: { title: string; detail: string }[]
}

export const QUICK_GUIDES: QuickGuide[] = [
  {
    id: 'job', recording: true, title: 'Start a job', description: 'Choose a customer and enter the scope and price.', action: 'Create a job', href: '/jobs/new',
    steps: [
      { title: 'Choose a customer', detail: 'On Today, choose New job. Search by name or enter a new customer.' },
      { title: 'Describe the work', detail: 'Add a job title. Confirm the address, then enter your price and scope.' },
      { title: 'Save the job', detail: 'Choose Save job. Check the customer details and contract amount.' }
    ]
  },
  {
    id: 'day', recording: true, title: 'Schedule a visit', description: 'Set a time and link the visit to a job.', action: 'Open your schedule', href: '/schedule',
    steps: [
      { title: 'Check your schedule', detail: 'Open Today to see your next visit and any calls you need to make.' },
      { title: 'Plan your next visit', detail: 'Choose Add visit. Enter a title, date, start time and duration.' },
      { title: 'Link the job', detail: 'Under Link to, find your job and confirm the address. Choose Save visit, then check Schedule.' }
    ]
  },
  {
    id: 'update', recording: true, title: 'Check a job', description: 'Find site photos, payments and outstanding balances.', action: 'Open your jobs', href: '/jobs',
    steps: [
      { title: 'Open a job', detail: 'In Jobs, choose a project to see the address and contact options.' },
      { title: 'Review site photos', detail: 'Choose Photos to see pictures from the site. Use Add photos to attach more.' },
      { title: 'Check payments', detail: 'With financial access, open Balance to check payments or Invoiced to see each invoice.' }
    ]
  },
  {
    id: 'quote', recording: true, title: 'Build a quote', description: 'Price the work and preview the customer copy.', action: 'Open your quotes', href: '/quotes',
    steps: [
      { title: 'Save a draft', detail: 'In Quotes, choose New quote. Select a customer, describe the work and choose Save quote.' },
      { title: 'Price the work', detail: 'Enter a quantity and rate for each item. Choose Add line, then check the total and deposit.' },
      { title: 'Preview the quote', detail: 'Open the customer preview below the terms. Check the site address, scope and pricing before sending.' }
    ]
  },
  {
    id: 'billing', recording: true, title: 'Create an invoice', description: 'Bill for a deposit or the remaining balance.', action: 'Open your money workspace', href: '/invoices',
    steps: [
      { title: 'Choose a job', detail: 'In Money, choose New invoice. Search for your customer and pick the job to bill.' },
      { title: 'Save a draft', detail: 'Check the amount, payment terms and due date. Choose Save invoice to create a draft.' },
      { title: 'Review before sending', detail: 'Confirm the recipient and balance. Record payments only after funds arrive.' }
    ]
  }
]

export function quickGuide(id: string | null) {
  return QUICK_GUIDES.find(guide => guide.id === id) ?? QUICK_GUIDES[0]
}
