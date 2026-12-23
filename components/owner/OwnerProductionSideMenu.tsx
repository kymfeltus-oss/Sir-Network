import AdminSideMenu from "@/app/admin/AdminSideMenu";

type OwnerProductionSideMenuProps = {
  active: "cockpit" | "graphics" | "broadcast" | "countdown" | "background";
};

/** The production pages' left menu: the same one as the admin workspace. */
export default function OwnerProductionSideMenu({ active }: OwnerProductionSideMenuProps) {
  return <AdminSideMenu active={active} production />;
}
