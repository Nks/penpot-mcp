/**
 * The unit suite never touches the network (see CLAUDE.md). A tool that would fetch something —
 * a font to measure a text with, say — finds the network down here and has to cope; a test that
 * needs `fetch` to answer stubs its own.
 */
import { vi } from 'vitest'

vi.stubGlobal('fetch', () => Promise.reject(new Error('no network in unit tests')))
