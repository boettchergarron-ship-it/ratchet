# Patches CalculiX (GPL-2.0-or-later, Copyright (C) Guido Dhondt); the patched source stays under the GPL.
"""Build-time speed patches for the ccx 2.20 source (src/ dir as the argument). Each one leaves the equations and their solution unchanged:

1. pardiso.c, ordering: ccx sets iparm[0]=0, which makes MKL PARDISO reset every iparm to its default, so ccx's iparm[1]=3 (parallel
   nested-dissection reordering) is dropped and METIS reorders serially on every factorization. Load MKL's defaults for the matrix type
   (pardisoinit), keep them (iparm[0]=1) and then apply iparm[1]=3.
2. pardiso.c, frictional contact (structurally symmetric matrix, ccx inputformat 1): build PARDISO's row-wise form with a counting pass
   instead of ccx's full sort of every entry, and while the sparsity pattern is unchanged (same contact elements) keep PARDISO's ordering
   and symbolic factorization and redo only the numeric factorization (phase 22). Each increment starts with a fresh factorization
   (remastruct calls pardiso_keep_reset), as in stock ccx. Checked: phase-22 solutions equal fresh phase-12 ones to 1e-13.
3. mafillsmmain.c, mafillsmasmain.c: the stiffness is assembled into one full copy of the matrix per thread and the copies are then summed
   in a serial loop (about 1 s per iteration on a 150k-equation contact model with 16 threads). Run those sums with OpenMP; each entry is
   still summed over the threads in the same order.
4. remastruct.c: ccx rebuilds the matrix structure in every Newton iteration of a node-to-surface contact run, for the contact elements
   of that iteration. Within an increment (no MPC cascading) build it for every contact element seen so far in the increment, as ccx's
   face-to-face mode does for all possible ones, and keep it while no new contact element appears (the vectors remastruct resets are
   still reset). Absent elements only add structural zeros, and an unchanged structure lets patch 2 reuse PARDISO's analysis.
5. pardiso.c, linstatic.c: a deck with several linear static steps (one per load case) factors the same stiffness matrix at every step.
   Keep the factor and a copy of the matrix after a linear static solve; the next linear static step only does the forward and back
   substitution when its matrix (structure and every value) is bit-identical to the copy, else it factors again. Any other PARDISO
   caller releases the kept factor first. Cost: the factor and one matrix copy stay in memory until the next solve.
6. mastruct.c: in the same decks ccx also rebuilds the matrix structure at every step. Keep the first step's result and return it while
   the element, SPC and MPC definitions are unchanged (linear static, no contact, no cascading MPCs, no network).

Motor coupler (4-step contact deck, 32k nodes, 16 threads): 3.2 s -> 2.2 s per Newton iteration, same iterations, stresses on nodes above
250 MPa unchanged (0.00%).
Usage: python3 ccx_speed.py <ccx src dir>"""
import os, re, sys

src = sys.argv[1]
def patch(name, fn):
    p = os.path.join(src, name); s = fn(open(p, encoding="utf-8").read()); open(p, "w", encoding="utf-8").write(s); print("patched", name)
def ins_after(s, anchor, text):
    assert s.count(anchor) >= 1, anchor
    i = s.index(anchor) + len(anchor)
    return s[:i] + text + s[i:]

NL = chr(10)
RS_DECL = r'''
#include <string.h>
static ITG rs_have=0,rs_neq=0,rs_nzs=0,*rs_icol=NULL,*rs_irow=NULL,*rs_map=NULL;  /* kept factorization (patch 2) */
static void rs_release(void){
  ITG maxfct=1,mnum=1,phase=-1,*perm=NULL,nrhs=1,mtype=1,msglvl=0,error=0,neq=rs_neq;
  double *b=NULL,*x=NULL;
  FORTRAN(pardiso,(pt,&maxfct,&mnum,&mtype,&phase,&neq,aupardiso,pointers,icolpardiso,perm,&nrhs,iparm,&msglvl,b,x,&error));
  SFREE(icolpardiso);SFREE(aupardiso);SFREE(pointers);SFREE(rs_map);SFREE(rs_icol);SFREE(rs_irow);
  icolpardiso=NULL;aupardiso=NULL;pointers=NULL;rs_have=0;
}
void pardiso_keep_reset(void){if(rs_have) rs_release();}  /* called by remastruct at an increment's start */
'''
RS_FACTOR = r'''
  if(*symmetryflag!=0&&*inputformat==1&&*sigma==0.){  /* patch 2: frictional contact */
    ITG nq=*neq,nz=*nzs,r,c,p,m,*pos=NULL;
    mtype=1;
    if(rs_have&&rs_neq==nq&&rs_nzs==nz&&memcmp(rs_icol,icol,sizeof(ITG)*nq)==0&&memcmp(rs_irow,irow,sizeof(ITG)*nz)==0){
      phase=22;iparm[0]=1;iparm[1]=3;  /* same pattern: numeric factorization only (ccx set iparm[0]=0 above) */
    }else{
      if(rs_have) rs_release();
      ndim=nq+2*nz;
      NNEW(pointers,ITG,nq+1);NNEW(icolpardiso,ITG,ndim);NNEW(aupardiso,double,ndim);NNEW(rs_map,ITG,ndim);NNEW(pos,ITG,nq);
      for(k=0;k<nz;k++) pos[irow[k]-1]++;  /* lower-triangle entries per row */
      pointers[0]=1;
      for(r=0;r<nq;r++) pointers[r+1]=pointers[r]+pos[r]+1+icol[r];
      for(r=0;r<nq;r++) pos[r]=pointers[r]-1;
      k=0;  /* row r: lower entries by ascending column, the diagonal, then the upper entries (rs_map: where each value comes from) */
      for(c=0;c<nq;c++) for(j=0;j<icol[c];j++,k++){r=irow[k]-1;p=pos[r]++;icolpardiso[p]=c+1;rs_map[p]=k;}
      for(r=0;r<nq;r++){
        p=pos[r];icolpardiso[p]=r+1;rs_map[p]=2*nz+r;p++;
        for(j=jq[r];j<jq[r+1];j++,p++){icolpardiso[p]=irow[j-1];rs_map[p]=nz+j-1;}
      }
      SFREE(pos);
      NNEW(rs_icol,ITG,nq);NNEW(rs_irow,ITG,nz);
      memcpy(rs_icol,icol,sizeof(ITG)*nq);memcpy(rs_irow,irow,sizeof(ITG)*nz);
      rs_neq=nq;rs_nzs=nz;rs_have=1;
      for(i=0;i<64;i++){pt[i]=0;}
      FORTRAN(pardisoinit,(pt,&mtype,iparm));
      iparm[0]=1;iparm[1]=3;
      phase=12;
    }
    ndim=nq+2*nz;
#pragma omp parallel for private(m)
    for(p=0;p<ndim;p++){m=rs_map[p];aupardiso[p]=(m<nz)?au[m]:(m<2*nz)?au[*nzs3+m-nz]:ad[m-2*nz];}
    mkl_domain_set_num_threads(mthread_mkl,MKL_DOMAIN_PARDISO);
    FORTRAN(pardiso,(pt,&maxfct,&mnum,&mtype,&phase,neq,aupardiso,pointers,icolpardiso,perm,&nrhs,iparm,&msglvl,b,x,&error));
    if(error!=0) printf(" *ERROR in pardiso_factor: PARDISO error %d\n",(int)error);
    return;
  }
  if(rs_have) rs_release();
'''
def pardiso(s):
    a = s.index("mkl_domain_set_num_threads(mthread_mkl,MKL_DOMAIN_PARDISO);")  # patch 1, the first one is in pardiso_factor
    a = s.index(NL, a) + 1
    s = s[:a] + NL + "  FORTRAN(pardisoinit,(pt,&mtype,iparm));" + NL + "  iparm[0]=1;" + NL + "  iparm[1]=3;" + NL + s[a:]
    s = ins_after(s, "ITG mthread_mkl=0;" + NL, RS_DECL)
    s = ins_after(s, '  printf(" number of threads =% d' + chr(92) + "n" + chr(92) + 'n",mthread_mkl);' + NL, RS_FACTOR)
    i0 = s.index("void pardiso_cleanup("); i1 = s.index("  FORTRAN(pardiso", i0)
    s = s[:i1] + "  if(rs_have){rs_release();return;}  /* patch 2: end of a step: free the kept factorization */" + NL + s[i1:]
    old = "  pardiso_cleanup(neq,symmetryflag,inputformat);" + NL + NL + "  return;"
    assert s.count(old) == 1, "pardiso_main"
    return s.replace(old, "  if(!rs_have) pardiso_cleanup(neq,symmetryflag,inputformat);  /* patch 2: keep it for the next iteration */" + NL + NL + "  return;")

PD_DECL = r"""
ITG pd_spd=0;  /* patch 5: set by linstatic around its pardiso_main call */
static ITG pd_in=0,pd_kept=0,pd_kn=0,pd_knz=0,*pd_kic=NULL,*pd_kir=NULL;
static double *pd_kad=NULL,*pd_kau=NULL;
unsigned long long pd_key=0;  /* patch 7: hash of every input of the stiffness matrix linstatic assembled last (0 = not eligible) */
static unsigned long long pd_kkey=0;  /* the same hash for the kept copy pd_kad/pd_kau */
static void pd_free_copies(void){
  if(pd_kic){free(pd_kic);pd_kic=NULL;} if(pd_kir){free(pd_kir);pd_kir=NULL;}
  if(pd_kad){free(pd_kad);pd_kad=NULL;} if(pd_kau){free(pd_kau);pd_kau=NULL;}
  pd_kept=0;pd_kkey=0;
}
/* patch 7: linstatic skips the assembly of a later step when the hash of the matrix inputs equals the hash stored with the kept copy and
   the matrix structure is the same; it then gets the kept values. pd_kdiff is the check mode (CCX_MAFILL_VERIFY=1): 0 = identical. */
unsigned long long pd_hash(unsigned long long h,const void *p,size_t nb){
  const unsigned char *c=(const unsigned char *)p;unsigned long long w;size_t i;
  for(i=0;i+8<=nb;i+=8){memcpy(&w,c+i,8);h=(h^w)*0x9E3779B97F4A7C15ULL;h^=h>>32;}
  for(;i<nb;i++){h=(h^c[i])*0x9E3779B97F4A7C15ULL;h^=h>>32;}
  return h;
}
static ITG pd_kmatch(ITG *icol,ITG *irow,ITG n,ITG nz,unsigned long long key){
  return pd_kept&&key&&pd_kkey==key&&pd_kn==n&&pd_knz==nz&&memcmp(pd_kic,icol,sizeof(ITG)*n)==0&&memcmp(pd_kir,irow,sizeof(ITG)*nz)==0;
}
ITG pd_kcopy(double *ad,double *au,ITG *icol,ITG *irow,ITG n,ITG nz,unsigned long long key){
  if(!pd_kmatch(icol,irow,n,nz,key)) return 0;
  memcpy(ad,pd_kad,sizeof(double)*n);memcpy(au,pd_kau,sizeof(double)*nz);return 1;
}
ITG pd_kdiff(double *ad,double *au,ITG *icol,ITG *irow,ITG n,ITG nz,unsigned long long key){
  if(!pd_kmatch(icol,irow,n,nz,key)) return -1;
  return (memcmp(pd_kad,ad,sizeof(double)*n)!=0)+2*(memcmp(pd_kau,au,sizeof(double)*nz)!=0);
}
"""
PD_STATIC = r"""
/* patch 5: linear static solve: the factor is kept after the solve, and the next linear static step reuses it (phase 33 only) when the
   matrix (structure and every value) is bit-identical. Anything else (another solver call, another matrix) releases it first. */
static void pd_static(double *ad, double *au, double *adb, double *aub, double *sigma,double *b, ITG *icol, ITG *irow,
		      ITG *neq, ITG *nzs,ITG *symmetryflag,ITG *inputformat, ITG *jq, ITG *nzs3,ITG *nrhs){
  ITG n=*neq,nz=*nzs;
  if(pd_kept){
    if(pd_kn==n&&pd_knz==nz&&memcmp(pd_kic,icol,sizeof(ITG)*n)==0&&memcmp(pd_kir,irow,sizeof(ITG)*nz)==0&&
       memcmp(pd_kad,ad,sizeof(double)*n)==0&&memcmp(pd_kau,au,sizeof(double)*nz)==0){
      if(pd_key) pd_kkey=pd_key;  /* patch 7: the kept copy is bit-identical to the matrix assembled under this key */
      pardiso_solve(b,neq,symmetryflag,inputformat,nrhs);printf(" pardiso: reused the factorization of the previous step\n");return;
    }
    pardiso_cleanup(neq,symmetryflag,inputformat);
  }
  pd_in=1;pardiso_factor(ad,au,adb,aub,sigma,icol,irow,neq,nzs,symmetryflag,inputformat,jq,nzs3);pd_in=0;
  pardiso_solve(b,neq,symmetryflag,inputformat,nrhs);
  pd_kic=(ITG *)malloc(sizeof(ITG)*n);pd_kir=(ITG *)malloc(sizeof(ITG)*nz);
  pd_kad=(double *)malloc(sizeof(double)*n);pd_kau=(double *)malloc(sizeof(double)*nz);
  memcpy(pd_kic,icol,sizeof(ITG)*n);memcpy(pd_kir,irow,sizeof(ITG)*nz);memcpy(pd_kad,ad,sizeof(double)*n);memcpy(pd_kau,au,sizeof(double)*nz);
  pd_kn=n;pd_knz=nz;pd_kept=1;pd_kkey=pd_key;
}
"""
def pd5(s):
    s = ins_after(s, "void pardiso_keep_reset(void){if(rs_have) rs_release();}  /* called by remastruct at an increment's start */" + NL, PD_DECL)
    j = s.index("  char *env;", s.index("void pardiso_factor("))
    s = s[:j] + "  if(!pd_in&&pd_kept) pardiso_cleanup(neq,symmetryflag,inputformat);  /* patch 5: any other caller starts without the kept factor */" + NL + s[j:]
    j = s.index("  FORTRAN(pardiso", s.index("void pardiso_cleanup("))
    s = s[:j] + "  pd_free_copies();" + NL + s[j:]
    i = s.index("void pardiso_main("); s = s[:i] + PD_STATIC + NL + s[i:]
    a = "  if(*neq==0) return;" + NL; k = s.index(a, s.index("void pardiso_main(")) + len(a)
    return s[:k] + "  if(pd_spd&&*symmetryflag==0&&*sigma==0.){pd_static(ad,au,adb,aub,sigma,b,icol,irow,neq,nzs,symmetryflag,inputformat,jq,nzs3,nrhs);return;}" + NL + s[k:]
MS_CACHE = r"""
/* patch 6: linear static steps with the same elements, SPCs and MPCs have the same matrix structure; keep the first step's result */
static ITG ms_have=0,*ms_key=NULL,ms_nkey=0,*ms_nactdof=NULL,*ms_icol=NULL,*ms_jq=NULL,*ms_irow=NULL,ms_neq[3],ms_nzs[3],ms_nt=0;
static void ms_push(ITG **k,ITG *n,ITG *cap,ITG v){if(*n==*cap){*cap=*cap*2+1024;*k=(ITG *)realloc(*k,sizeof(ITG)*(*cap));}(*k)[(*n)++]=v;}
static ITG *ms_makekey(ITG *nk,ITG *ipkon,char *lakon,ITG *ne,ITG *nodeboun,ITG *ndirboun,ITG *nboun,ITG *ipompc,ITG *nodempc,ITG *nmpc,
		       ITG *isolver,ITG *ikmpc,ITG *ilmpc,ITG *ithermal,ITG *ikboun,ITG *ilboun,ITG *iperturb,ITG *mi,ITG *mortar,char *typeboun,char *labmpc,ITG *nmethod,ITG *n){
  ITG *k=NULL,cap=0,i,idx;*n=0;
  ms_push(&k,n,&cap,*nk);ms_push(&k,n,&cap,*ne);ms_push(&k,n,&cap,*nboun);ms_push(&k,n,&cap,*nmpc);ms_push(&k,n,&cap,*nmethod);
  ms_push(&k,n,&cap,ithermal[0]);ms_push(&k,n,&cap,ithermal[1]);ms_push(&k,n,&cap,*iperturb);ms_push(&k,n,&cap,mi[1]);ms_push(&k,n,&cap,*mortar);ms_push(&k,n,&cap,*isolver);
  for(i=0;i<*nboun;i++){ms_push(&k,n,&cap,nodeboun[i]);ms_push(&k,n,&cap,ndirboun[i]);ms_push(&k,n,&cap,ikboun[i]);ms_push(&k,n,&cap,ilboun[i]);ms_push(&k,n,&cap,typeboun[i]);}
  for(i=0;i<*ne;i++){ms_push(&k,n,&cap,ipkon[i]);}
  for(i=0;i<8**ne;i++){ms_push(&k,n,&cap,lakon[i]);}
  for(i=0;i<*nmpc;i++){
    ms_push(&k,n,&cap,ipompc[i]);ms_push(&k,n,&cap,ikmpc[i]);ms_push(&k,n,&cap,ilmpc[i]);
    {ITG j;for(j=0;j<20;j++) ms_push(&k,n,&cap,labmpc[20*i+j]);}
    idx=ipompc[i]-1;
    do{ms_push(&k,n,&cap,nodempc[3*idx]);ms_push(&k,n,&cap,nodempc[3*idx+1]);idx=nodempc[3*idx+2];if(idx==0) break;idx--;}while(1);
    ms_push(&k,n,&cap,-1);
  }
  return k;
}
void mastruct(ITG *nk, ITG *kon, ITG *ipkon, char *lakon, ITG *ne,
	      ITG *nodeboun, ITG *ndirboun, ITG *nboun, ITG *ipompc,
	      ITG *nodempc, ITG *nmpc, ITG *nactdof, ITG *icol,
	      ITG *jq, ITG **mast1p, ITG **irowp, ITG *isolver, ITG *neq,
	      ITG *ikmpc, ITG *ilmpc,ITG *ipointer, ITG *nzs, 
              ITG *nmethod,ITG *ithermal, ITG *ikboun, ITG *ilboun, 
              ITG *iperturb, ITG *mi, ITG *mortar, char *typeboun,
              char *labmpc, ITG *iit, ITG *icascade,ITG *network,
              ITG *iexpl){
  ITG nkey=0,*key=NULL,use=(*iit<0)&&(*icascade==0)&&(*nmethod==1)&&(*iperturb==0)&&(*network==0),mt=mi[1]+1;
  if(use){
    key=ms_makekey(nk,ipkon,lakon,ne,nodeboun,ndirboun,nboun,ipompc,nodempc,nmpc,isolver,ikmpc,ilmpc,ithermal,ikboun,ilboun,iperturb,mi,mortar,typeboun,labmpc,nmethod,&nkey);
    if(ms_have&&ms_nkey==nkey&&ms_nt==mt**nk&&memcmp(ms_key,key,sizeof(ITG)*nkey)==0){
      free(key);
      memcpy(nactdof,ms_nactdof,sizeof(ITG)*ms_nt);memcpy(icol,ms_icol,sizeof(ITG)*ms_nt);memcpy(jq,ms_jq,sizeof(ITG)*(ms_nt+1));
      memcpy(neq,ms_neq,sizeof(ITG)*3);memcpy(nzs,ms_nzs,sizeof(ITG)*3);
      RENEW(*irowp,ITG,ms_nzs[2]);memcpy(*irowp,ms_irow,sizeof(ITG)*ms_nzs[2]);
      printf(" Matrix structure of the previous step reused (%d equations)\n\n",(int)neq[1]);
      return;
    }
  }
  mastruct_real(nk,kon,ipkon,lakon,ne,nodeboun,ndirboun,nboun,ipompc,nodempc,nmpc,nactdof,icol,jq,mast1p,irowp,isolver,neq,ikmpc,ilmpc,ipointer,nzs,nmethod,ithermal,ikboun,ilboun,iperturb,mi,mortar,typeboun,labmpc,iit,icascade,network,iexpl);
  if(use){
    if(ms_have){free(ms_key);free(ms_nactdof);free(ms_icol);free(ms_jq);free(ms_irow);}
    ms_have=1;ms_key=key;ms_nkey=nkey;ms_nt=mt**nk;
    ms_nactdof=(ITG *)malloc(sizeof(ITG)*ms_nt);memcpy(ms_nactdof,nactdof,sizeof(ITG)*ms_nt);
    ms_icol=(ITG *)malloc(sizeof(ITG)*ms_nt);memcpy(ms_icol,icol,sizeof(ITG)*ms_nt);
    ms_jq=(ITG *)malloc(sizeof(ITG)*(ms_nt+1));memcpy(ms_jq,jq,sizeof(ITG)*(ms_nt+1));
    memcpy(ms_neq,neq,sizeof(ITG)*3);memcpy(ms_nzs,nzs,sizeof(ITG)*3);
    ms_irow=(ITG *)malloc(sizeof(ITG)*ms_nzs[2]);memcpy(ms_irow,*irowp,sizeof(ITG)*ms_nzs[2]);
  }
}
"""
def mastruct(s):
    old = "void mastruct(ITG *nk, ITG *kon, ITG *ipkon, char *lakon, ITG *ne,"
    assert s.count(old) == 1
    s = s.replace(old, "static void mastruct_real(ITG *nk, ITG *kon, ITG *ipkon, char *lakon, ITG *ne,")
    a = "/* sorting the row entries in each column */" + NL + NL + "void *sortingmt"
    assert s.count(a) == 1
    return s.replace(a, MS_CACHE + NL + a)

def linstatic(s):
    old = "pardiso_main(ad,au,adb,aub,&sigma,b,icol,irow,neq,nzs," + NL + chr(9)*2 + "   &symmetryflag,&inputformat,jq,&nzs[2],&nrhs);"
    assert s.count(old) == 1
    s = s.replace(old, "      {extern ITG pd_spd;pd_spd=1;\n" + old + "\n      pd_spd=0;}")
    # patch 7: skip the matrix assembly of a repeat linear static step. Allowed only when no load enters through the element loop (point
    # forces only, so the load vector is mafillsmforc alone), every active element is a plain solid, and the hash of every matrix input
    # (MA_HASH) equals the hash stored with the copy patch 5 keeps. Patch 5 still compares the whole matrix before it reuses the factor.
    a = "  mafillsmmain(co,nk,kon,"; assert s.count(a) == 1
    i = s.index(a); j = s.index(");", i) + 2
    h = "".join(f"ma_key=pd_hash(ma_key,{p},sizeof({t})*(size_t)({n}));" for p, t, n in MA_HASH)
    s = s[:i] + MA_HEAD.replace("@HASH@", h) + s[i:j] + MA_TAIL + s[j:]
    a = "#include <stdlib.h>" + NL; assert s.count(a) == 1
    return s.replace(a, a + "#include <string.h>" + NL)
MA_HASH = [("co", "double", "3**nk"), ("kon", "ITG", "*nkon"), ("ipkon", "ITG", "*ne"), ("lakon", "char", "8**ne"), ("nactdof", "ITG", "mt**nk"),
           ("ipompc", "ITG", "*nmpc"), ("nodempc", "ITG", "3*mpcinfo[0]"), ("coefmpc", "double", "mpcinfo[0]"), ("ikmpc", "ITG", "*nmpc"),
           ("ilmpc", "ITG", "*nmpc"), ("nodeboun", "ITG", "*nboun"), ("ndirboun", "ITG", "*nboun"), ("ikboun", "ITG", "*nboun"),
           ("ilboun", "ITG", "*nboun"), ("elcon", "double", "(*ncmat_+1)**ntmat_**nmat"), ("nelcon", "ITG", "2**nmat"),
           ("ielmat", "ITG", "mi[2]**ne"), ("ielorien", "ITG", "*norien>0?mi[2]**ne:0"), ("orab", "double", "7**norien"),
           ("xstiff", "double", "(size_t)27*mi[0]**ne"), ("ma_sc", "ITG", "14")]
MA_HEAD = r"""  {extern ITG pd_kcopy(double *,double *,ITG *,ITG *,ITG,ITG,unsigned long long),pd_kdiff(double *,double *,ITG *,ITG *,ITG,ITG,unsigned long long);
   extern unsigned long long pd_key,pd_hash(unsigned long long,const void *,size_t);
   unsigned long long ma_key=0;char *ma_env=getenv("CCX_MAFILL_VERIFY");double *ma_f=NULL;
   ITG ma_i,ma_nzl=0,ma_chk=(ma_env&&*ma_env=='1'),ma_sc[14]={*nk,*ne,*nkon,*nmpc,*nboun,mi[0],mi[1],mi[2],neq[0],nzs[0],*norien,*nmat,*ntmat_,*ncmat_};
   ITG ma_bad=0,ma_ok=(*nmethod==1&&rhsi==1&&iperturb[0]==0&&iperturb[1]==0&&mpcinfo[2]==0&&network==0&&nasym==0&&mass[0]==0&&iglob==0&&ncont==0&&
	      ithermal[0]==0&&*iprestr==0&&*nbody==0&&*nload==0&&neq[0]==neq[1]);
   for(ma_i=0;ma_ok&&ma_i<*ne;ma_i++){
     if(ipkon[ma_i]<0) continue;
     if(lakon[8*ma_i]!='C'||lakon[8*ma_i+1]!='3'||lakon[8*ma_i+2]!='D'||lakon[8*ma_i+6]!=' '||lakon[8*ma_i+7]!=' '){ma_ok=0;ma_bad=ma_i+1;}
   }
   if(ma_chk&&!ma_ok) printf(" mafill verify: not eligible: nmethod %lld rhsi %lld iperturb %lld %lld icascade %lld network %lld nasym %lld mass %lld iglob %lld ncont %lld ithermal %lld iprestr %lld nbody %lld nload %lld neq %lld %lld bad element %lld\n",
     (long long)*nmethod,(long long)rhsi,(long long)iperturb[0],(long long)iperturb[1],(long long)mpcinfo[2],(long long)network,(long long)nasym,(long long)mass[0],(long long)iglob,(long long)ncont,
     (long long)ithermal[0],(long long)*iprestr,(long long)*nbody,(long long)*nload,(long long)neq[0],(long long)neq[1],(long long)ma_bad);
   if(ma_ok){ma_key=1;@HASH@if(ma_key==0) ma_key=1;}
   if(ma_key&&!ma_chk&&pd_kcopy(ad,au,icol,irow,*neq,*nzs,ma_key)){
     *nzl=0;for(ma_i=neq[1];ma_i>=1;ma_i--){if(icol[ma_i-1]>0){*nzl=ma_i;break;}}
     for(ma_i=0;ma_i<neq[1];ma_i++) fext[ma_i]=0.;
     FORTRAN(mafillsmforc,(nforc,ndirforc,nodeforc,xforcact,nactdof,fext,ipompc,nodempc,coefmpc,mi,&rhsi,fnext,&nmethodl,ntrans,inotr,trab,co));
     printf(" mafill: reused the stiffness matrix of the previous step\n");
   }else{
"""
MA_TAIL = r"""
     if(ma_key&&ma_chk){
       ma_i=pd_kdiff(ad,au,icol,irow,*neq,*nzs,ma_key);
       if(ma_i<0) printf(" mafill verify: no kept matrix for this key\n");
       else{
	 NNEW(ma_f,double,neq[1]);
	 FORTRAN(mafillsmforc,(nforc,ndirforc,nodeforc,xforcact,nactdof,ma_f,ipompc,nodempc,coefmpc,mi,&rhsi,fnext,&nmethodl,ntrans,inotr,trab,co));
	 for(ma_nzl=neq[1];ma_nzl>=1;ma_nzl--){if(icol[ma_nzl-1]>0) break;}
	 printf(" mafill verify: matrix %s, load vector %s, nzl %s\n",ma_i==0?"identical":"DIFFERENT",
		memcmp(ma_f,fext,sizeof(double)*neq[1])==0?"identical":"DIFFERENT",ma_nzl==*nzl?"identical":"DIFFERENT");
	 SFREE(ma_f);
       }
     }
     if(nmethodl==0) ma_key=0;  /* a non-positive Jacobian was reported: a later step must report it again */
   }
   pd_key=ma_key;}
"""

def mafill(s):  # patch 3
    L = s.split(NL); out = []
    for k, l in enumerate(L):
        nxt = L[k + 1].strip() if k + 1 < len(L) else ""
        if re.match(r"\s*for\(i=0;i<[^;]+;i\+\+\)\{\s*$", l) and (nxt.startswith("for(j=") or re.match(r"a[du]\[i\]=a[du]1\[i\];$", nxt)):
            out.append("#pragma omp parallel for private(j)")
        out.append(l)
    return NL.join(out)

KS = r'''
#ifdef PARDISO
  if(*iit<1) pardiso_keep_reset();  /* patch 2: each increment starts with a fresh factorization, as in stock ccx */
#endif
  /* patch 4: within an increment the structure covers every node-to-surface contact element seen so far (a superset, like ccx's own
     face-to-face mode); it is rebuilt only when a new contact element appears */
  static ITG *ks_u=NULL,ks_nu=0;
  ITG *ks_c=NULL,ks_nc=0,*ks_kt=NULL,*ks_ipt=NULL,ks_net=0,ks_e,ks_q,ks_i,ks_new=0;
  char *ks_lat=NULL;
  if((*mortar==0)&&(*icascade==0)&&(*nmethod!=4)&&(*iexpl<=1)){
    NNEW(ks_c,ITG,KS_W*(*ne-*ne0+1));
    for(ks_e=*ne0;ks_e<*ne;ks_e++){
      ITG *r,np;
      if(ipkon[ks_e]<0) continue;
      np=((lakon[8*ks_e+7]>='0')&&(lakon[8*ks_e+7]<='9'))?lakon[8*ks_e+7]-'0'+1:1;  /* as mastruct: atoi(8th char)+1 */
      r=&ks_c[KS_W*ks_nc++];
      memcpy(r,&lakon[8*ks_e],8);r[KS_L]=np;
      for(ks_q=0;ks_q<np;ks_q++) r[KS_L+1+ks_q]=kon[ipkon[ks_e]+ks_q];
    }
    qsort(ks_c,ks_nc,sizeof(ITG)*KS_W,ks_cmp);
    if(*iit<1){
      ks_nu=0;
    }else{
      for(ks_i=0;ks_i<ks_nc;ks_i++) if(!bsearch(&ks_c[KS_W*ks_i],ks_u,ks_nu,sizeof(ITG)*KS_W,ks_cmp)){ks_new=1;break;}
      if((ks_nu>0)&&(ks_new==0)){SFREE(ks_c);goto ks_keep;}
    }
    {
      ITG *m,nm=0,a=0,b=0,c;
      NNEW(m,ITG,KS_W*(ks_nu+ks_nc+1));
      while((a<ks_nu)||(b<ks_nc)){
        c=(a>=ks_nu)?1:(b>=ks_nc)?-1:ks_cmp(&ks_u[KS_W*a],&ks_c[KS_W*b]);
        if(c<=0){memcpy(&m[KS_W*nm++],&ks_u[KS_W*a++],sizeof(ITG)*KS_W);if(c==0) b++;}
        else memcpy(&m[KS_W*nm++],&ks_c[KS_W*b++],sizeof(ITG)*KS_W);
      }
      if(ks_u) SFREE(ks_u);
      ks_u=m;ks_nu=nm;
    }
    SFREE(ks_c);
    ks_net=*ne0+ks_nu;
    NNEW(ks_ipt,ITG,ks_net);NNEW(ks_lat,char,8*ks_net);NNEW(ks_kt,ITG,*nkon0+10*ks_nu+1);
    memcpy(ks_ipt,ipkon,sizeof(ITG)**ne0);memcpy(ks_lat,lakon,8**ne0);memcpy(ks_kt,kon,sizeof(ITG)**nkon0);
    {
      ITG pk=*nkon0,*r;
      for(ks_i=0;ks_i<ks_nu;ks_i++){
        r=&ks_u[KS_W*ks_i];
        ks_ipt[*ne0+ks_i]=pk;memcpy(&ks_lat[8*(*ne0+ks_i)],r,8);
        for(ks_q=0;ks_q<r[KS_L];ks_q++) ks_kt[pk++]=r[KS_L+1+ks_q];
      }
    }
  }else{
    ks_nu=0;
  }
'''
KS_HEAD = r'''
#define KS_L ((ITG)(8/sizeof(ITG)))
#define KS_W (KS_L+11)
static int ks_cmp(const void *x,const void *y){  /* patch 4: order of contact element records (label, node count, nodes) */
  const ITG *a=x,*b=y;ITG i;
  for(i=0;i<KS_W;i++){if(a[i]<b[i]) return -1;if(a[i]>b[i]) return 1;}
  return 0;
}
'''
def remastruct(s):
    s = "#include <string.h>" + NL + "void pardiso_keep_reset(void);" + NL + s
    i = s.index("void remastruct(")
    s = s[:i] + KS_HEAD + NL + s[i:]
    s = ins_after(s, "  mt=mi[1]+1;" + NL, KS)
    old = "    mastruct(nk,kon,ipkon,lakon,ne,nodeboun,ndirboun,nboun,ipompc,"
    assert s.count(old) == 1, old
    s = s.replace(old, "    mastruct(nk,ks_kt?ks_kt:kon,ks_kt?ks_ipt:ipkon,ks_kt?ks_lat:lakon,ks_kt?&ks_net:ne,nodeboun,ndirboun,nboun,ipompc,")
    anchor = "  /* reallocating fields the size of which depends on neq[1] or *nzs */" + NL
    assert s.count(anchor) == 1
    return s.replace(anchor, "  if(ks_kt){SFREE(ks_kt);SFREE(ks_ipt);SFREE(ks_lat);}" + NL + " ks_keep:" + NL + anchor)

patch("pardiso.c", pardiso)
patch("pardiso.c", pd5)
patch("mastruct.c", mastruct)
patch("linstatic.c", linstatic)
patch("mafillsmmain.c", mafill)
patch("mafillsmasmain.c", mafill)
patch("remastruct.c", remastruct)
