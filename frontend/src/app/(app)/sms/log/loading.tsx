import { ListSkeleton, LoadingScreen, PageHeaderSkeleton, TabsSkeleton } from "@/components/ui/skeleton";

export default function Loading() {
  return (
    <LoadingScreen label="Loading SMS log">
      <PageHeaderSkeleton back />
      <TabsSkeleton count={4} />
      <ListSkeleton rows={8} className="mt-4" />
    </LoadingScreen>
  );
}
