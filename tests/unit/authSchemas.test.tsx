import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import React from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Input } from '@/components/ui/Input';
import { loginSchema, signupSchema, type SignupFormValues } from '@/lib/auth/schemas';

afterEach(() => {
  cleanup();
});

describe('auth Zod schemas', () => {
  describe('signupSchema', () => {
    it('accepts valid signup input', () => {
      const result = signupSchema.safeParse({
        name: 'Yogender verma',
        email: '248r1a66c8@gmail.com',
        password: '1234567890',
      });

      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data).toEqual({
          name: 'Yogender verma',
          email: '248r1a66c8@gmail.com',
          password: '1234567890',
        });
      }
    });

    it('rejects invalid name, email, and short password', () => {
      const result = signupSchema.safeParse({
        name: ' ',
        email: 'invalid-email',
        password: 'short',
      });

      expect(result.success).toBe(false);
      if (!result.success) {
        const fieldErrors = result.error.flatten().fieldErrors;
        expect(fieldErrors.name).toContain('Name must be at least 2 characters');
        expect(fieldErrors.email).toContain('Please enter a valid email address');
        expect(fieldErrors.password).toContain('Password must be at least 8 characters');
      }
    });
  });

  describe('loginSchema', () => {
    it('accepts valid login input', () => {
      const result = loginSchema.safeParse({
        email: '248r1a66c8@gmail.com',
        password: 'secretpassword',
      });

      expect(result.success).toBe(true);
    });

    it('rejects invalid email and short password', () => {
      const result = loginSchema.safeParse({
        email: 'bad',
        password: '123',
      });

      expect(result.success).toBe(false);
      if (!result.success) {
        const fieldErrors = result.error.flatten().fieldErrors;
        expect(fieldErrors.email).toContain('Please enter a valid email address');
        expect(fieldErrors.password).toContain('Password must be at least 6 characters');
      }
    });
  });

  describe('Input + react-hook-form + zodResolver integration', () => {
    function TestSignupForm({ onValidSubmit }: { onValidSubmit: (data: SignupFormValues) => void }) {
      const {
        register,
        handleSubmit,
        formState: { errors },
      } = useForm<SignupFormValues>({
        resolver: zodResolver(signupSchema),
        defaultValues: { name: '', email: '', password: '' },
      });

      return (
        <form onSubmit={handleSubmit(onValidSubmit)}>
          <Input {...register('name')} label="Full Name" error={errors.name?.message} />
          <Input {...register('email')} type="email" label="Email Address" error={errors.email?.message} />
          <Input {...register('password')} type="password" label="Password" error={errors.password?.message} />
          <button type="submit">Submit</button>
        </form>
      );
    }

    it('forwards registered values from Input so valid input submits without errors', async () => {
      const onValidSubmit = vi.fn();
      render(<TestSignupForm onValidSubmit={onValidSubmit} />);

      fireEvent.change(screen.getByLabelText('Full Name'), {
        target: { value: 'Yogender verma' },
      });
      fireEvent.change(screen.getByLabelText('Email Address'), {
        target: { value: '248r1a66c8@gmail.com' },
      });
      fireEvent.change(screen.getByLabelText('Password'), {
        target: { value: '1234567890' },
      });

      fireEvent.click(screen.getByRole('button', { name: 'Submit' }));

      await waitFor(() => {
        expect(onValidSubmit).toHaveBeenCalledWith(
          {
            name: 'Yogender verma',
            email: '248r1a66c8@gmail.com',
            password: '1234567890',
          },
          expect.anything(),
        );
      });
      expect(screen.queryByRole('alert')).toBeNull();
    });

    it('shows validation errors when invalid input is submitted through Input', async () => {
      const onValidSubmit = vi.fn();
      render(<TestSignupForm onValidSubmit={onValidSubmit} />);

      fireEvent.click(screen.getByRole('button', { name: 'Submit' }));

      await waitFor(() => {
        expect(screen.getByText('Name must be at least 2 characters')).toBeInTheDocument();
        expect(screen.getByText('Please enter a valid email address')).toBeInTheDocument();
        expect(screen.getByText('Password must be at least 8 characters')).toBeInTheDocument();
      });
      expect(onValidSubmit).not.toHaveBeenCalled();
    });
  });

  describe('OAuth feature flag gating', () => {
    const setupLoginPageMocks = () => {
      vi.doMock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
      vi.doMock('framer-motion', () => ({
        AnimatePresence: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
        motion: new Proxy(
          {},
          {
            get: (_target, prop) => {
              const Tag = String(prop) as keyof React.JSX.IntrinsicElements;
              const MotionTag = React.forwardRef<HTMLElement, Record<string, unknown>>(
                ({ children, initial, animate, exit, transition, whileHover, whileTap, variants, ...rest }, ref) => {
                  void initial;
                  void animate;
                  void exit;
                  void transition;
                  void whileHover;
                  void whileTap;
                  void variants;
                  return React.createElement(Tag, { ...rest, ref }, children as React.ReactNode);
                },
              );
              MotionTag.displayName = `motion.${String(prop)}`;
              return MotionTag;
            },
          },
        ),
      }));
    };

    it('defaults Google and GitHub auth flags to false and hides social buttons on LoginPage', async () => {
      vi.resetModules();
      delete process.env.NEXT_PUBLIC_ENABLE_GOOGLE_AUTH;
      delete process.env.NEXT_PUBLIC_ENABLE_GITHUB_AUTH;
      setupLoginPageMocks();

      const { FEATURE_FLAGS } = await import('@/lib/featureFlags');
      expect(FEATURE_FLAGS.ENABLE_GOOGLE_AUTH).toBe(false);
      expect(FEATURE_FLAGS.ENABLE_GITHUB_AUTH).toBe(false);

      const { default: LoginPage } = await import('@/app/(auth)/login/page');
      render(<LoginPage />);
      expect(screen.queryByRole('button', { name: /GitHub/i })).toBeNull();
      expect(screen.queryByRole('button', { name: /Google/i })).toBeNull();
    });

    it('shows only enabled OAuth provider buttons when env flags are true', async () => {
      vi.resetModules();
      process.env.NEXT_PUBLIC_ENABLE_GOOGLE_AUTH = 'true';
      process.env.NEXT_PUBLIC_ENABLE_GITHUB_AUTH = 'false';
      setupLoginPageMocks();

      const { FEATURE_FLAGS } = await import('@/lib/featureFlags');
      expect(FEATURE_FLAGS.ENABLE_GOOGLE_AUTH).toBe(true);
      expect(FEATURE_FLAGS.ENABLE_GITHUB_AUTH).toBe(false);

      const { default: LoginPage } = await import('@/app/(auth)/login/page');
      render(<LoginPage />);
      expect(screen.queryByRole('button', { name: /GitHub/i })).toBeNull();
      expect(screen.getByRole('button', { name: /Google/i })).toBeInTheDocument();

      delete process.env.NEXT_PUBLIC_ENABLE_GOOGLE_AUTH;
      delete process.env.NEXT_PUBLIC_ENABLE_GITHUB_AUTH;
    });
  });
});
