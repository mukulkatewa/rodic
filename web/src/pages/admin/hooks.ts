import { useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api';

export type AdminUser = { id: number; name: string; email: string; role: string; designation: string | null; officerLevel: number | null; active: boolean; companyId: number | null; company: string | null };
export type AdminPackage = { id: number; code: string; name: string; chainageFrom: string | null; chainageTo: string | null; companyId: number; contractor: string };

export const useUsers = () => useQuery({ queryKey: ['admin-users'], queryFn: () => api<AdminUser[]>('/admin/users') });
export const usePackages = () => useQuery({ queryKey: ['admin-packages'], queryFn: () => api<AdminPackage[]>('/admin/packages') });
export const useOfficers = () => {
  const q = useUsers();
  return { ...q, data: q.data?.filter((u) => u.role === 'OFFICER' && u.active) };
};
