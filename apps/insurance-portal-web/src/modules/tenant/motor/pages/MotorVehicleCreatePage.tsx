import { useNavigate } from 'react-router-dom';
import { PageHeader } from '@/components/shared/PageHeader';
import { useCreateMotorVehicle, useMotorCustomers } from '../hooks';
import { MotorVehicleForm } from '../components/MotorVehicleForm';

export function MotorVehicleCreatePage() {
  const navigate = useNavigate();
  const { data: customerOptions = [] } = useMotorCustomers();
  const createMutation = useCreateMotorVehicle();

  return (
    <div className="space-y-6">
      <PageHeader
        back={'/apps/underwrite/motor/vehicles'}
        title="Create Motor Vehicle"
        description="Add a vehicle to the motor register"
      />

      <MotorVehicleForm
        customerOptions={customerOptions}
        isPending={createMutation.isPending}
        submitLabel="Create Vehicle"
        onSubmit={(values) =>
          createMutation.mutate(values, {
            onSuccess: () => navigate('/apps/underwrite/motor/vehicles'),
          })
        }
      />
    </div>
  );
}
