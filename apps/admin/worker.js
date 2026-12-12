import openNext from './.open-next/worker.js'
import { receiveQuestionReports } from './src/lib/question-report-queue'

export * from './.open-next/worker.js'
export default { ...openNext, queue: receiveQuestionReports }
