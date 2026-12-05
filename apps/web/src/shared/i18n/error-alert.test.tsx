import { render, screen } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { describe, expect, it } from 'vitest';

import { ApiError } from '../api';
import { markReauthCancelled } from '../api/api-error';

import { ErrorAlert } from './error-alert';
import { createI18n } from './setup';

function renderAlert(secondsLeft: number) {
  const error = new ApiError({ status: 429, code: 'RATE_LIMITED', title: 'Too many requests' });
  return render(
    <I18nextProvider i18n={createI18n('en-US')}>
      <ErrorAlert error={error} secondsLeft={secondsLeft} />
    </I18nextProvider>,
  );
}

describe('ErrorAlert', () => {
  it('keeps the countdown outside the role="alert" so it is announced only once', () => {
    renderAlert(30);
    const alert = screen.getByRole('alert');
    expect(alert).not.toHaveTextContent('30');
    const timer = screen.getByRole('timer');
    expect(timer).toHaveTextContent('Try again in 30 s.');
    expect(alert).not.toContainElement(timer);
  });

  it('shows no timer when there is no wait', () => {
    renderAlert(0);
    expect(screen.queryByRole('timer')).not.toBeInTheDocument();
  });

  describe('when the person cancelled the identity check and the screen opts in', () => {
    const cancelled = () => {
      const error = new ApiError({ status: 403, code: 'AUTHZ.REAUTH_REQUIRED', title: 'Reauth' });
      markReauthCancelled(error);
      return error;
    };
    const renderCancelled = (onRetry?: () => void) =>
      render(
        <I18nextProvider i18n={createI18n('en-US')}>
          <ErrorAlert
            {...(onRetry === undefined ? {} : { onRetry })}
            error={cancelled()}
            quietWhenReauthCancelled
          />
        </I18nextProvider>,
      );

    it('says nothing without a retry action', () => {
      const { container } = renderCancelled();
      expect(container).toBeEmptyDOMElement();
    });

    it('offers only the retry button, with no error message', () => {
      renderCancelled(() => undefined);
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
    });

    it('keeps showing the original error on screens that do not opt in', () => {
      render(
        <I18nextProvider i18n={createI18n('en-US')}>
          <ErrorAlert error={cancelled()} />
        </I18nextProvider>,
      );
      expect(screen.getByRole('alert')).toBeInTheDocument();
    });

    it('still shows a reauth error that was not cancelled', () => {
      const error = new ApiError({ status: 403, code: 'AUTHZ.REAUTH_REQUIRED', title: 'Reauth' });
      render(
        <I18nextProvider i18n={createI18n('en-US')}>
          <ErrorAlert error={error} />
        </I18nextProvider>,
      );
      expect(screen.getByRole('alert')).toBeInTheDocument();
    });
  });
});
