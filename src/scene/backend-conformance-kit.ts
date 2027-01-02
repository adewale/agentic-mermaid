// Gives the backend registry its executable conformance kit. Imported by the
// entries that offer host registration and backend descriptors; every other
// entry draws with built-ins, which the test suite proves, and ships no kit.
import { installBackendConformanceKit } from './backend.ts'
import { runBackendConformance } from './backend-conformance.ts'

installBackendConformanceKit(runBackendConformance)
