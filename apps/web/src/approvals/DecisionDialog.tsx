import type { Approval, DecideApproval } from '@crewledger/contracts';
import { useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from '../shared/api';
import { withDaysWritten } from '../shared/dates';
import { TextAreaField, textOf } from '../shared/form';
import { FormDialog } from '../shared/FormDialog';
import { Moment } from '../shared/Moment';
import { Steps } from './Steps';

export type Decision = DecideApproval['decision'];

export function DecisionDialog({
  approval,
  decision,
  onClose,
}: {
  approval: Approval;
  decision: Decision;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const isApproval = decision === 'approve';
  const { summary, requestedBy, requestedAt, onBehalfOf, steps, stepId } = approval;

  const save = async (form: FormData) => {
    // A decision changes what it was about, such as a balance or a week. Nobody here knows what
    // that is, so every page loads again when someone opens it.
    const reload = () => queryClient.invalidateQueries();
    const body: DecideApproval = { decision, comment: textOf(form, 'comment') };
    try {
      await api(`/api/app/approvals/${stepId}/decide`, { method: 'POST', body });
    } catch (error) {
      // Somebody else was faster, or it is not for the reader any more. The list is out of date.
      if (error instanceof ApiError && [403, 404, 409].includes(error.status)) await reload();
      throw error;
    }
    await reload();
  };

  return (
    <FormDialog
      title={isApproval ? 'Approve this request' : 'Reject this request'}
      action={isApproval ? 'Approve' : 'Reject'}
      danger={!isApproval}
      save={save}
      onClose={onClose}
    >
      <p>
        <strong>{withDaysWritten(summary)}</strong>
        <br />
        From {requestedBy.name}, <Moment at={requestedAt} />
      </p>
      {onBehalfOf && <p className="notice">You decide this for {onBehalfOf.name}.</p>}
      {steps.length > 1 && <Steps steps={steps} />}
      <TextAreaField
        label={isApproval ? 'Comment, if you have one' : 'Why you reject it'}
        name="comment"
        hint={`${requestedBy.name} can read it, and so can whoever decides next.`}
        maxLength={1000}
        data-autofocus
      />
    </FormDialog>
  );
}
