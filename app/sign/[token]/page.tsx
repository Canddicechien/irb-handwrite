import Workspace from '../../workspace';
export default async function SignPage({params}: {params: Promise<{token:string}>}) {
  const {token} = await params;
  return <Workspace token={token} />;
}
