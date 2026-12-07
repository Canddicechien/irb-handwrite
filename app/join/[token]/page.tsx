import Join from './join';
export default async function JoinPage({params}: {params: Promise<{token:string}>}) {
  const {token} = await params;
  return <Join token={token} />;
}
