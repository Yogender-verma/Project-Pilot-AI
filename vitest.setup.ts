import '@testing-library/jest-dom/vitest';
import { vi } from 'vitest';

// Next.js server-only throws outside RSC/Node server bundles (e.g., Vitest jsdom).
vi.mock('server-only', () => ({}));
