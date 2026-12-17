import { supabase } from '../../lib/supabaseClient';
import { getCurrentOrganization } from './workspaceService';
import { SparkCode } from '../../types/domain';

type SparkCodeInput = Omit<SparkCode, 'id' | 'createdAt' | 'updatedAt' | 'status'>;


function mapSparkCodeRow(row: any): SparkCode {
  return {
    id: row.id,
    contentAssetId: row.content_asset_id,
    usageRightId: row.usage_right_id,
    code: row.code ?? '',
    startDate: row.start_date,
    expirationDate: row.expiration_date,
    durationDays: row.duration_days,
    status: row.status === 'Revoked' ? 'Revoked' : row.expiration_date < new Date().toISOString().slice(0, 10) ? 'Expired' : row.start_date > new Date().toISOString().slice(0, 10) ? 'Upcoming' : 'Active',
    notes: row.notes ?? '',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function validateSparkCode(input: SparkCodeInput): void {
  if (!input.contentAssetId || !input.usageRightId) {
    throw new Error('Select a content asset and its usage-right record.');
  }
  if (!input.code.trim()) throw new Error('Spark Code is required.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.startDate) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(input.expirationDate) ||
      Number.isNaN(Date.parse(input.startDate)) ||
      Number.isNaN(Date.parse(input.expirationDate))) {
    throw new Error('Enter valid start and expiration dates.');
  }
  if (input.expirationDate < input.startDate) {
    throw new Error('Expiration date cannot be earlier than the start date.');
  }
  if (!Number.isInteger(input.durationDays) || input.durationDays <= 0) {
    throw new Error('Duration must be a positive whole number of days.');
  }
}

async function validateSparkCodeAssociations(
  contentAssetId: string,
  usageRightId: string,
  organizationId: string
): Promise<void> {
  const [{ data: asset, error: assetError }, { data: right, error: rightError }] =
    await Promise.all([
      supabase
        .from('content_assets')
        .select('id')
        .eq('id', contentAssetId)
        .eq('organization_id', organizationId)
        .maybeSingle(),
      supabase
        .from('usage_rights')
        .select('id, content_asset_id')
        .eq('id', usageRightId)
        .eq('organization_id', organizationId)
        .maybeSingle(),
    ]);

  if (assetError) throw assetError;
  if (rightError) throw rightError;
  if (!asset) throw new Error('Select a content asset from this workspace.');
  if (!right || right.content_asset_id !== contentAssetId) {
    throw new Error('Select a usage-right record linked to this content asset.');
  }
}

export async function listSparkCodesRecord(): Promise<SparkCode[]> {
  const { organizationId } = await getCurrentOrganization();
  const { data, error } = await supabase
    .from('spark_codes')
    .select('*')
    .eq('organization_id', organizationId)
    .order('expiration_date', { ascending: true });

  if (error) throw error;
  return (data ?? []).map(mapSparkCodeRow);
}

export async function createSparkCodeRecord(
  input: SparkCodeInput
): Promise<SparkCode> {
  validateSparkCode(input);
  const { organizationId } = await getCurrentOrganization();
  await validateSparkCodeAssociations(
    input.contentAssetId,
    input.usageRightId,
    organizationId
  );

  const { data, error } = await supabase
    .from('spark_codes')
    .insert({
      organization_id: organizationId,
      content_asset_id: input.contentAssetId,
      usage_right_id: input.usageRightId,
      code: input.code.trim(),
      start_date: input.startDate,
      expiration_date: input.expirationDate,
      duration_days: input.durationDays,
      status: 'Active',
      notes: input.notes.trim() || null,
    })
    .select('*')
    .single();

  if (error) throw error;
  return mapSparkCodeRow(data);
}

export async function updateSparkCodeRecord(
  id: string,
  patch: Partial<SparkCodeInput>
): Promise<SparkCode> {
  const { organizationId } = await getCurrentOrganization();
  const { data: currentRow, error: currentError } = await supabase
    .from('spark_codes')
    .select('*')
    .eq('id', id)
    .eq('organization_id', organizationId)
    .maybeSingle();

  if (currentError) throw currentError;
  if (!currentRow) {
    throw new Error('Spark Code could not be found or you do not have permission to update it.');
  }

  const current = mapSparkCodeRow(currentRow);
  const updated: SparkCodeInput = {
    contentAssetId: patch.contentAssetId ?? current.contentAssetId,
    usageRightId: patch.usageRightId ?? current.usageRightId,
    code: patch.code ?? current.code,
    startDate: patch.startDate ?? current.startDate,
    expirationDate: patch.expirationDate ?? current.expirationDate,
    durationDays: patch.durationDays ?? current.durationDays,
    notes: patch.notes ?? current.notes,
  };
  validateSparkCode(updated);
  await validateSparkCodeAssociations(
    updated.contentAssetId,
    updated.usageRightId,
    organizationId
  );

  const { data, error } = await supabase
    .from('spark_codes')
    .update({
      content_asset_id: updated.contentAssetId,
      usage_right_id: updated.usageRightId,
      code: updated.code.trim(),
      start_date: updated.startDate,
      expiration_date: updated.expirationDate,
      duration_days: updated.durationDays,
      status: current.status === 'Revoked' ? 'Revoked' : 'Active',
      notes: updated.notes.trim() || null,
    })
    .eq('id', id)
    .eq('organization_id', organizationId)
    .select('*')
    .maybeSingle();

  if (error) throw error;
  if (!data) throw new Error('Spark Code could not be updated or you do not have permission.');
  return mapSparkCodeRow(data);
}

export async function revokeSparkCodeRecord(id: string): Promise<SparkCode> {
  const { organizationId } = await getCurrentOrganization();
  const { data, error } = await supabase
    .from('spark_codes')
    .update({ status: 'Revoked' })
    .eq('id', id)
    .eq('organization_id', organizationId)
    .neq('status', 'Revoked')
    .select('*')
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new Error('Spark Code is already revoked or could not be found.');
  return mapSparkCodeRow(data);
}

export async function deleteSparkCodeRecord(id: string): Promise<void> {
  const { organizationId } = await getCurrentOrganization();
  const { data, error } = await supabase
    .from('spark_codes')
    .delete()
    .eq('id', id)
    .eq('organization_id', organizationId)
    .select('id')
    .maybeSingle();

  if (error) throw error;
  if (!data) {
    throw new Error('Spark Code could not be deleted. It may no longer exist or you may not have permission.');
  }
}
