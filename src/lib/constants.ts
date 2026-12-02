import type { ComponentType } from 'react';
import { Lightbulb, SprayCan, Trash2, type LucideProps, MapPin, X, Car, TreeDeciduous, Footprints, Signpost, Droplets } from 'lucide-react';
import { PotholeIcon } from '@/components/icons/pothole-icon';
import type { IssueCategory } from '@/lib/issue-values';

export { ISSUE_PRIORITIES, ISSUE_STATUSES } from '@/lib/issue-values';

type IconComponent = ComponentType<LucideProps>;

export const ISSUE_CATEGORIES: { value: IssueCategory; label: string; icon: IconComponent }[] = [
  { value: 'pothole', label: 'Pothole', icon: PotholeIcon },
  { value: 'streetlight_out', label: 'Streetlight Out', icon: Lightbulb },
  { value: 'trash_overflow', label: 'Trash Overflow', icon: Trash2 },
  { value: 'graffiti', label: 'Graffiti', icon: SprayCan },
  { value: 'abandoned_vehicle', label: 'Abandoned Vehicle', icon: Car },
  { value: 'fallen_tree', label: 'Fallen Tree', icon: TreeDeciduous },
  { value: 'broken_sidewalk', label: 'Broken Sidewalk', icon: Footprints },
  { value: 'damaged_sign', label: 'Damaged Sign', icon: Signpost },
  { value: 'water_leak', label: 'Water Leak', icon: Droplets },
];

export const ICONS = {
    pothole: PotholeIcon,
    streetlight_out: Lightbulb,
    trash_overflow: Trash2,
    graffiti: SprayCan,
    abandoned_vehicle: Car,
    fallen_tree: TreeDeciduous,
    broken_sidewalk: Footprints,
    damaged_sign: Signpost,
    water_leak: Droplets,
    mapPin: MapPin,
    x: X
}
