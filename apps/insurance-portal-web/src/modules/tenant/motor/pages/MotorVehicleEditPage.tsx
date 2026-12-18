import { useNavigate, useParams } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { PageHeader } from '@/components/shared/PageHeader';
import {
  useMotorCustomers,
  useMotorVehicle,
  useUpdateMotorVehicle,
} from '../hooks';
import { MotorVehicleForm } from '../components/MotorVehicleForm';
import { vehicleRecordToRegisterValues } from '../vehicleRegisterForm';
import { usePageTitle } from '@/modules/shared/meta/page-title';

export function MotorVehicleEditPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { data: customerOptions = [] } = useMotorCustomers();
  const { data: vehicle, isLoading } = useMotorVehicle(id);
  usePageTitle(
    vehicle && `Edit Vehicle ${vehicle.registration_no ?? vehicle.id}`,
  );
  const updateMutation = useUpdateMotorVehicle(id);

  if (isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-[700px] w-full" />
      </div>
    );
  }

  if (!vehicle) {
    return (
      <div className="text-center py-24 text-slate-500">
        <p className="font-medium">Vehicle not found</p>
        <Button
          variant="link"
          onClick={() => navigate('/apps/underwrite/motor/vehicles')}
        >
          Back to Vehicles
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        back={`/apps/underwrite/motor/vehicles/${vehicle.id}`}
        title="Edit Motor Vehicle"
        meta={vehicle.registration_no ?? vehicle.id}
      />

      <MotorVehicleForm
        customerOptions={customerOptions}
        isPending={updateMutation.isPending}
        submitLabel="Save Changes"
        defaultValues={vehicleRecordToRegisterValues(vehicle)}
        onSubmit={(values) =>
          updateMutation.mutate(values, {
            onSuccess: () =>
              navigate(`/apps/underwrite/motor/vehicles/${vehicle.id}`),
          })
        }
      />
    </div>
  );
}
