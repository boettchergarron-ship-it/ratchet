# Patches CalculiX (GPL-2.0-or-later, Copyright (C) Guido Dhondt); the patched source stays under the GPL.
"""Build-time speed patches for the ccx 2.24 source (src/ dir as the argument; ported from 2.20, which it no longer fits: mastruct and
linstatic have other signatures there). Each one leaves the equations and their solution unchanged:

1. pardiso.c, ordering: ccx sets iparm[0]=0, which makes MKL PARDISO reset every iparm to its default, so ccx's iparm[1]=3 (parallel
   nested-dissection reordering) is dropped and METIS reorders serially on every factorization. Load MKL's defaults for the matrix type
   (pardisoinit), keep them (iparm[0]=1) and then apply iparm[1]=3.
2. pardiso.c, frictional contact (structurally symmetric matrix, ccx inputformat 1): build PARDISO's row-wise form with a counting pass
   instead of ccx's full sort of every entry, and while the sparsity pattern is unchanged (same contact elements) keep PARDISO's ordering
   and symbolic factorization and redo only the numeric factorization (phase 22). Each increment starts with a fresh factorization
   (remastruct calls pardiso_keep_reset), as in stock ccx. Checked: phase-22 solutions equal fresh phase-12 ones to 1e-13.
   The same for frictionless contact (symmetric matrix, mtype -2, symmetryflag 0): only the pardiso_main call in nonlingeo's Newton loop
   (nonlingeo.c sets pd_nlc=1 around it when ncont!=0 and mortar!=1) keeps the factorization; every other symmetric caller (linear static,
   frequency, buckling, sigma!=0, the call before the loop) releases a kept one and factors as before. CCX_SYMREUSE: unset or 1 = on, 0 = off.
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
8. mafillsmmain.c, nonlingeo.c: every Newton iteration of a contact run assembles the stiffness of all solids again, though without NLGEOM
   it does not change (the contact elements do). In a static step without NLGEOM, no mass, buckling, thermal or prestress, keep the
   assembled ad, au and (rhsi==1) element-loop fext of the frozen set F = plain C3D solids that touch no dependent node of a labelled
   MPC (RIGID, KNOT, ...; nonlinmpc rewrites their coefficients). Later calls assemble only the other ("live") elements, through a masked
   copy of ipkon, and add the kept values; the kept values are valid while the hash (patch 7's pd_hash) of every input of F's assembly is
   unchanged, and are remapped when the matrix structure grew (a new contact element) or dropped as a miss. All of it runs in the main
   thread; the live pass uses one thread unless it has over 20000 elements. The sum equals the stock assembly up to summation order.
   CCX_KCACHE: unset or 1 = on, 0 = off (code path as after patches 1-7), verify = also assemble the stock way each call and print
   hit/miss/remap with the max relative difference of ad, au, fext. Except with 0, one line at program end: hits, misses, remaps, elements.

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
void FORTRAN(pardisoinit,(long long *,ITG *,ITG *));  /* not declared in pardiso.h; gcc 14 rejects the implicit declaration */
static ITG rs_have=0,rs_neq=0,rs_nzs=0,rs_mt=1,*rs_icol=NULL,*rs_irow=NULL,*rs_map=NULL;  /* kept factorization (patch 2); rs_mt = its PARDISO matrix type (1 friction, -2 symmetric) */
ITG pd_nlc=0;  /* patch 2: set by nonlingeo around the pardiso_main call of a contact Newton iteration */
static ITG rs_symon=-1;  /* CCX_SYMREUSE: -1 not read yet, 0 off, 1 on */
static void rs_release(void){
  ITG maxfct=1,mnum=1,phase=-1,*perm=NULL,nrhs=1,mtype=rs_mt,msglvl=0,error=0,neq=rs_neq;
  double *b=NULL,*x=NULL;
  FORTRAN(pardiso,(pt,&maxfct,&mnum,&mtype,&phase,&neq,aupardiso,pointers,icolpardiso,perm,&nrhs,iparm,&msglvl,b,x,&error));
  SFREE(icolpardiso);SFREE(aupardiso);SFREE(pointers);SFREE(rs_map);SFREE(rs_icol);SFREE(rs_irow);rs_map=NULL;rs_icol=NULL;rs_irow=NULL;
  icolpardiso=NULL;aupardiso=NULL;pointers=NULL;rs_have=0;
}
void pardiso_keep_reset(void){if(rs_have) rs_release();}  /* called by remastruct at an increment's start */
'''
RS_FACTOR = r'''
  if(rs_symon<0){env=getenv("CCX_SYMREUSE");rs_symon=(env&&atoi(env)==0)?0:1;}
  if(*symmetryflag==0&&pd_nlc&&rs_symon&&*sigma==0.){  /* patch 2: frictionless contact, Newton iteration of nonlingeo */
    ITG nq=*neq,nz=*nzs,r;
    mtype=-2;
    if(rs_have&&rs_mt==-2&&rs_neq==nq&&rs_nzs==nz&&memcmp(rs_icol,icol,sizeof(ITG)*nq)==0&&memcmp(rs_irow,irow,sizeof(ITG)*nz)==0){
      phase=22;iparm[0]=1;iparm[1]=3;  /* same pattern: refill the values (same order as ccx's loop below), numeric factorization only */
      k=0;l=0;
      for(r=0;r<nq;r++){aupardiso[k++]=ad[r];for(j=0;j<icol[r];j++,l++) aupardiso[k++]=au[l];}
    }else{
      if(rs_have) rs_release();
      ndim=nq+nz;
      NNEW(pointers,ITG,nq+1);NNEW(icolpardiso,ITG,ndim);NNEW(aupardiso,double,ndim);
      k=0;l=0;pointers[nq]=ndim+1;
      for(r=0;r<nq;r++){pointers[r]=k+1;icolpardiso[k]=r+1;aupardiso[k++]=ad[r];for(j=0;j<icol[r];j++,l++){icolpardiso[k]=irow[l];aupardiso[k++]=au[l];}}
      NNEW(rs_icol,ITG,nq);NNEW(rs_irow,ITG,nz);
      memcpy(rs_icol,icol,sizeof(ITG)*nq);memcpy(rs_irow,irow,sizeof(ITG)*nz);
      rs_neq=nq;rs_nzs=nz;rs_have=1;rs_mt=-2;
      for(i=0;i<64;i++){pt[i]=0;}
      FORTRAN(pardisoinit,(pt,&mtype,iparm));
      iparm[0]=1;iparm[1]=3;
      phase=12;
    }
    mkl_domain_set_num_threads(mthread_mkl,MKL_DOMAIN_PARDISO);
    FORTRAN(pardiso,(pt,&maxfct,&mnum,&mtype,&phase,neq,aupardiso,pointers,icolpardiso,perm,&nrhs,iparm,&msglvl,b,x,&error));
    if(error!=0) printf(" *ERROR in pardiso_factor: PARDISO error %d\n",(int)error);
    return;
  }
  if(*symmetryflag!=0&&*inputformat==1&&*sigma==0.){  /* patch 2: frictional contact */
    ITG nq=*neq,nz=*nzs,r,c,p,m,*pos=NULL;
    mtype=1;
    if(rs_have&&rs_mt==1&&rs_neq==nq&&rs_nzs==nz&&memcmp(rs_icol,icol,sizeof(ITG)*nq)==0&&memcmp(rs_irow,irow,sizeof(ITG)*nz)==0){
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
      rs_neq=nq;rs_nzs=nz;rs_have=1;rs_mt=1;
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
              ITG *iexpl,ITG *ielmat,char *matname){
  ITG nkey=0,*key=NULL,use,mt=mi[1]+1,ms_i,ms_u=0;
  /* 2.24: a substructure (superelement, label U...) takes its dofs from a matrix file that the key does not cover: no cache then */
  for(ms_i=0;ms_i<*ne;ms_i++) if(ipkon[ms_i]>=0&&lakon[8*ms_i]=='U') ms_u=1;
  use=(*iit<0)&&(*icascade==0)&&(*nmethod==1)&&(*iperturb==0)&&(*network==0)&&(ms_u==0);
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
  mastruct_real(nk,kon,ipkon,lakon,ne,nodeboun,ndirboun,nboun,ipompc,nodempc,nmpc,nactdof,icol,jq,mast1p,irowp,isolver,neq,ikmpc,ilmpc,ipointer,nzs,nmethod,ithermal,ikboun,ilboun,iperturb,mi,mortar,typeboun,labmpc,iit,icascade,network,iexpl,ielmat,matname);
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
     FORTRAN(mafillsmforc,(nforc,ndirforc,nodeforc,xforcact,nactdof,fext,ipompc,nodempc,coefmpc,mi,&rhsi,fnext,nmethod,ntrans,inotr,trab,co));
     printf(" mafill: reused the stiffness matrix of the previous step\n");
   }else{
"""
MA_TAIL = r"""
     if(ma_key&&ma_chk){
       ma_i=pd_kdiff(ad,au,icol,irow,*neq,*nzs,ma_key);
       if(ma_i<0) printf(" mafill verify: no kept matrix for this key\n");
       else{
	 NNEW(ma_f,double,neq[1]);
	 FORTRAN(mafillsmforc,(nforc,ndirforc,nodeforc,xforcact,nactdof,ma_f,ipompc,nodempc,coefmpc,mi,&rhsi,fnext,nmethod,ntrans,inotr,trab,co));
	 for(ma_nzl=neq[1];ma_nzl>=1;ma_nzl--){if(icol[ma_nzl-1]>0) break;}
	 printf(" mafill verify: matrix %s, load vector %s, nzl %s\n",ma_i==0?"identical":"DIFFERENT",
		memcmp(ma_f,fext,sizeof(double)*neq[1])==0?"identical":"DIFFERENT",ma_nzl==*nzl?"identical":"DIFFERENT");
	 SFREE(ma_f);
       }
     }
     if(*nmethod==0) ma_key=0;  /* a non-positive Jacobian was reported: a later step must report it again */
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

K8_C = r"""
/* patch 8: keep the stiffness of the frozen solids (F) across the Newton iterations of a nonlinear static step; see ccx_speed.py */
char *k8_lab=NULL;ITG k8_in=0;  /* set by nonlingeo around its Newton-loop call */
static ITG k8_reg=0,k8_have=0,k8_n0=0,k8_n1=0,k8_nz=0,*k8_jq=NULL,*k8_irow=NULL,k8_nF=0,k8_nL=0;
static long long k8_hit=0,k8_miss=0,k8_remap=0,k8_inel=0,k8_calls=0;
static unsigned long long k8_key=0;
static double *k8_ad=NULL,*k8_au=NULL,*k8_fext=NULL;
static void k8_drop(void){
  if(k8_jq){free(k8_jq);k8_jq=NULL;} if(k8_irow){free(k8_irow);k8_irow=NULL;}
  if(k8_ad){free(k8_ad);k8_ad=NULL;} if(k8_au){free(k8_au);k8_au=NULL;} if(k8_fext){free(k8_fext);k8_fext=NULL;}
  k8_have=0;
}
static void k8_report(void){
  printf(" CCX_KCACHE: %lld calls, %lld hits, %lld misses, %lld remaps, %lld not eligible; last call: %lld frozen, %lld live elements\n",
	 k8_calls,k8_hit,k8_miss,k8_remap,k8_inel,(long long)k8_nF,(long long)k8_nL);
  fflush(stdout);k8_drop();
}
static ITG k8_nope(char *lk){
  if(lk[3]=='8'&&lk[4]=='I') return 11;
  if(lk[3]=='2'&&lk[4]=='0') return 20;
  if(lk[3]=='8') return 8;
  if(lk[3]=='1'&&lk[4]=='0') return 10;
  if(lk[3]=='4') return 4;
  if(lk[3]=='1'&&lk[4]=='5') return 15;
  if(lk[3]=='6') return 6;
  return 0;
}
/* position in the new structure (jq,irow) of every entry of the kept one; NULL if a nonzero kept entry has no place there */
static ITG *k8_map(ITG *jq,ITG *irow,ITG n){
  ITG c,k,p,pe,*pos=(ITG *)malloc(sizeof(ITG)*(k8_nz>0?k8_nz:1));
  for(c=0;c<n;c++){
    p=jq[c]-1;pe=jq[c+1]-1;
    for(k=k8_jq[c]-1;k<k8_jq[c+1]-1;k++){
      while(p<pe&&irow[p]<k8_irow[k]) p++;
      if(p<pe&&irow[p]==k8_irow[k]){pos[k]=p;p++;}
      else if(k8_au[k]!=0.){free(pos);return NULL;}
      else pos[k]=-1;
    }
  }
  return pos;
}
static double k8_rel(double *a,double *b,size_t n){
  double d=0.,m=0.;size_t i;
  for(i=0;i<n;i++){if(fabs(a[i]-b[i])>d) d=fabs(a[i]-b[i]);if(fabs(b[i])>m) m=fabs(b[i]);}
  return m>0.?d/m:d;
}
void mafillsmmain(@SIG@){
  extern unsigned long long pd_hash(unsigned long long,const void *,size_t);
  char *env,*sd,*lk,*isF=NULL,*tn=NULL;
  ITG *ipk=NULL,*pos=NULL,i,j,k,m,idx,nn,nope,imat,io,nF=0,nL=0,nLa=0,mt=mi[1]+1,nm0=*nmethod,nmv=0,ok,state=0;
  unsigned long long h;
  int verify;
  double *ad_v=NULL,*au_v=NULL,*fext_v=NULL;
  char *lab=k8_lab;ITG in=k8_in;
  k8_in=0;k8_lab=NULL;
  if(!in){@R0@;return;}
  env=getenv("CCX_KCACHE");
  if(env&&env[0]=='0'&&env[1]=='\0'){@R0@;return;}
  verify=(env&&strcmp(env,"verify")==0);
  if(!k8_reg){k8_reg=1;atexit(k8_report);}
  k8_calls++;
  ok=(*nmethod==1&&*stiffness==1&&*buckling==0&&mass[0]==0&&mass[1]==0&&*coriolis==0&&*iexpl<=1&&*mortar==0&&*mortartrafoflag==0&&
      ithermal[0]==0&&*iprestr==0&&iperturb[0]!=1&&iperturb[1]==0&&*network==0&&neq[0]==neq[1]&&nzs[2]==nzs[1]&&*ne0>0&&*ne0<=*ne);
  /* loads that only read xload (no user subroutine, no submodel or interface load) and body forces of type centrifugal or gravity */
  for(k=0;ok&&k<*nload;k++){
    sd=sideload+20*k;
    if(!((sd[0]=='P'||(sd[0]=='B'&&(sd[1]=='X'||sd[1]=='Y'||sd[1]=='Z')))&&sd[2]==' '&&sd[3]==' ')) ok=0;
  }
  for(k=0;ok&&k<*nbody;k++) if(ibody[3*k]!=1&&ibody[3*k]!=2) ok=0;
  if(ok){
    isF=(char *)calloc(*ne,1);tn=(char *)calloc(*nk,1);ipk=(ITG *)malloc(sizeof(ITG)*(*ne));
    for(m=0;m<*nmpc;m++) if(lab[20*m]!=' '&&lab[20*m]!='\0'){
      idx=ipompc[m]-1;if(idx<0) continue;
      nn=nodempc[3*idx];if(nn>=1&&nn<=*nk) tn[nn-1]=1;  /* dependent node of a labelled MPC */
    }
    for(i=0;i<*ne0;i++){
      lk=lakon+8*i;
      if(ipkon[i]<0) continue;
      if(lk[0]!='C'||lk[1]!='3'||lk[2]!='D'||lk[6]!=' '||lk[7]!=' ') continue;
      nope=k8_nope(lk);if(nope==0) continue;
      imat=ielmat[mi[2]*i];if(imat<1) continue;
      for(j=0;j<nope;j++){nn=kon[ipkon[i]+j];if(nn<1||nn>*nk||tn[nn-1]) break;}
      if(j<nope) continue;
      isF[i]=1;nF++;
    }
    for(i=0;i<*ne;i++) if(ipkon[i]>=0&&!isF[i]){nL++;if(*nasym==0||i<*ne0) nLa++;}  /* nLa: what pass 2 assembles (friction: contact elements go to mafillsmasmain) */
    if(nF==0) ok=0;
  }
  if(!ok){
    k8_inel++;
    if(verify) printf(" CCX_KCACHE verify: call %lld not eligible (nmethod %lld iperturb %lld %lld ithermal %lld nload %lld nbody %lld mortar %lld neq %lld %lld nzs %lld %lld frozen %lld)\n",
		      k8_calls,(long long)*nmethod,(long long)iperturb[0],(long long)iperturb[1],(long long)ithermal[0],(long long)*nload,(long long)*nbody,
		      (long long)*mortar,(long long)neq[0],(long long)neq[1],(long long)nzs[1],(long long)nzs[2],(long long)nF);
    free(isF);free(tn);free(ipk);
    @R0@;return;
  }
  /* hash of every input of F's assembly */
  {
    ITG sc[24]={*nk,*ne0,*nmpc,mi[0],mi[1],mi[2],neq[0],neq[1],*norien,*ntmat_,*ncmat_,*intscheme,*iexpl,*nmethod,iperturb[0],iperturb[1],*nload,*nbody,*rhsi,*stiffness,*kscale,nF,*mortar,0};
    h=pd_hash(0x9E3779B97F4A7C15ULL,sc,sizeof(sc));
    h=pd_hash(h,co,sizeof(double)*3*(size_t)*nk);
    h=pd_hash(h,nactdof,sizeof(ITG)*(size_t)mt*(size_t)*nk);
    if(*nload>0){
      h=pd_hash(h,nelemload,sizeof(ITG)*2*(size_t)*nload);h=pd_hash(h,sideload,20*(size_t)*nload);h=pd_hash(h,xload,sizeof(double)*2*(size_t)*nload);
    }
    for(m=0;m<*nmpc;m++) if(lab[20*m]==' '||lab[20*m]=='\0'){  /* unlabelled MPCs (*EQUATION): the chain of terms and coefficients */
      h=pd_hash(h,&m,sizeof(m));idx=ipompc[m]-1;
      while(idx>=0){
	h=pd_hash(h,&nodempc[3*idx],sizeof(ITG)*2);h=pd_hash(h,&coefmpc[idx],sizeof(double));
	idx=nodempc[3*idx+2]-1;
      }
    }
    for(i=0;i<*ne0;i++) if(isF[i]){
      nope=k8_nope(lakon+8*i);imat=ielmat[mi[2]*i];
      h=pd_hash(h,&i,sizeof(i));h=pd_hash(h,&ipkon[i],sizeof(ITG));h=pd_hash(h,lakon+8*i,8);
      h=pd_hash(h,&kon[ipkon[i]],sizeof(ITG)*nope);
      h=pd_hash(h,&ielmat[mi[2]*i],sizeof(ITG)*mi[2]);
      h=pd_hash(h,&nelcon[2*(imat-1)],sizeof(ITG)*2);
      h=pd_hash(h,&rhcon[2*(size_t)*ntmat_*(imat-1)],sizeof(double)*2);
      if(*norien>0){
	h=pd_hash(h,&ielorien[mi[2]*i],sizeof(ITG)*mi[2]);io=ielorien[mi[2]*i];
	if(io>0) h=pd_hash(h,&orab[7*(io-1)],sizeof(double)*7);
      }
      for(j=0;j<mi[0];j++) h=pd_hash(h,&xstiff[(size_t)27*((size_t)mi[0]*i+j)],sizeof(double)*21);
      if(*nbody>0){
	idx=i+1;
	while(idx!=0){
	  k=ipobody[2*(idx-1)];if(k==0) break;
	  h=pd_hash(h,&k,sizeof(k));h=pd_hash(h,&ibody[3*(k-1)],sizeof(ITG)*3);h=pd_hash(h,&xbody[7*(k-1)],sizeof(double)*7);
	  idx=ipobody[2*(idx-1)+1];
	}
      }
    }
    if(h==0) h=1;
  }
  k8_nF=nF;k8_nL=nL;
  if(verify){  /* the stock assembly into separate arrays */
    NNEW(ad_v,double,neq[1]);NNEW(au_v,double,nzs[2]);NNEW(fext_v,double,neq[1]);
    @RV@;nmv=*nmethod;*nmethod=nm0;
  }
  if(k8_have&&k8_key==h&&k8_n0==neq[0]&&k8_n1==neq[1]){
    if(k8_nz==nzs[1]&&memcmp(k8_jq,jq,sizeof(ITG)*(neq[1]+1))==0&&memcmp(k8_irow,irow,sizeof(ITG)*nzs[1])==0) state=1;
    else{pos=k8_map(jq,irow,neq[1]);if(pos) state=2;}
  }
  if(state==0){  /* miss: pass 1 over F only, keep it */
    for(i=0;i<*ne;i++) ipk[i]=(ipkon[i]>=0&&!isF[i])?-2-ipkon[i]:ipkon[i];
    k8_noforc=1;k8_cap=0;
    @RI@;
    k8_noforc=0;
    if(*nmethod==0){  /* non-positive Jacobian in F: let the stock assembly report it */
      *nmethod=nm0;free(isF);free(tn);free(ipk);free(ad_v);free(au_v);free(fext_v);k8_drop();
      @R0@;return;
    }
    k8_drop();
    k8_jq=(ITG *)malloc(sizeof(ITG)*(neq[1]+1));memcpy(k8_jq,jq,sizeof(ITG)*(neq[1]+1));
    k8_irow=(ITG *)malloc(sizeof(ITG)*(nzs[1]>0?nzs[1]:1));memcpy(k8_irow,irow,sizeof(ITG)*nzs[1]);
    k8_ad=(double *)malloc(sizeof(double)*neq[1]);memcpy(k8_ad,ad,sizeof(double)*neq[1]);
    k8_au=(double *)malloc(sizeof(double)*(nzs[2]>0?nzs[2]:1));memcpy(k8_au,au,sizeof(double)*nzs[2]);
    if(*rhsi==1){k8_fext=(double *)malloc(sizeof(double)*neq[1]);memcpy(k8_fext,fext,sizeof(double)*neq[1]);}
    k8_key=h;k8_n0=neq[0];k8_n1=neq[1];k8_nz=nzs[1];k8_have=1;
    k8_miss++;
  }else if(state==1) k8_hit++;
  else k8_remap++;
  /* pass 2 over the live elements (everything but F), then add the kept values */
  for(i=0;i<*ne;i++) ipk[i]=(ipkon[i]>=0&&isF[i])?-2-ipkon[i]:ipkon[i];
  if(nLa==0){
    memset(ad,0,sizeof(double)*neq[1]);memset(au,0,sizeof(double)*nzs[2]);if(*rhsi==1) memset(fext,0,sizeof(double)*neq[1]);
    *nzl=0;for(i=neq[1];i>=1;i--){if(icol[i-1]>0){*nzl=i;break;}}
    FORTRAN(mafillsmforc,(nforc,ndirforc,nodeforc,xforc,nactdof,fext,ipompc,nodempc,coefmpc,mi,rhsi,fnext,nmethod,ntrans,inotr,trab,co));
  }else{
    k8_cap=1+(ITG)(nLa/20000);k8_noforc=0;
    @RI@;
    k8_cap=0;
  }
  {
    ITG nzk=nzs[2];
#pragma omp parallel for
    for(i=0;i<neq[1];i++) ad[i]+=k8_ad[i];
    if(state!=2){
#pragma omp parallel for
      for(i=0;i<nzk;i++) au[i]+=k8_au[i];
    }else for(k=0;k<k8_nz;k++) if(pos[k]>=0) au[pos[k]]+=k8_au[k];
    if(*rhsi==1){
#pragma omp parallel for
      for(i=0;i<neq[1];i++) fext[i]+=k8_fext[i];
    }
  }
  if(state==2){  /* a successful remap replaces the kept structure and values: the next call with this structure is a direct add */
    ITG *njq=(ITG *)malloc(sizeof(ITG)*(neq[1]+1)),*nir=(ITG *)malloc(sizeof(ITG)*(nzs[1]>0?nzs[1]:1));
    double *nau=(double *)calloc(nzs[2]>0?nzs[2]:1,sizeof(double));
    for(k=0;k<k8_nz;k++) if(pos[k]>=0) nau[pos[k]]=k8_au[k];
    memcpy(njq,jq,sizeof(ITG)*(neq[1]+1));memcpy(nir,irow,sizeof(ITG)*nzs[1]);
    free(k8_jq);free(k8_irow);free(k8_au);
    k8_jq=njq;k8_irow=nir;k8_au=nau;k8_nz=nzs[1];
  }
  if(verify){
    printf(" CCX_KCACHE verify: call %lld %s, frozen %lld live %lld, max|diff|/max|stock|: ad %.3e au %.3e fext %.3e\n",k8_calls,
	   state==0?"miss":(state==1?"hit":"remap"),(long long)nF,(long long)nL,k8_rel(ad,ad_v,neq[1]),k8_rel(au,au_v,nzs[2]),
	   *rhsi==1?k8_rel(fext,fext_v,neq[1]):0.);
    if(nmv==0) *nmethod=0;
  }
  if(*nmethod==0) k8_drop();
  free(pos);free(isF);free(tn);free(ipk);free(ad_v);free(au_v);free(fext_v);
}
"""
def mafill8(s):  # patch 8, after patch 3 (its loop matcher must not see the wrapper)
    i = s.index("void mafillsmmain("); j = s.index("){", i)
    sig = s[i + len("void mafillsmmain("):j]
    names = [re.search(r"(\w+)\s*$", p.strip()).group(1) for p in sig.split(",")]
    def call(over):
        return "mafillsmmain_real(" + ",".join(over.get(n, n) for n in names) + ")"
    s = s[:i] + "static ITG k8_cap=0,k8_noforc=0;  /* patch 8: thread cap for a pass, no point forces in pass 1 */" + NL + "static void mafillsmmain_real(" + s[i + len("void mafillsmmain("):]
    a = "  if(*ne<num_cpus) num_cpus=*ne;"; assert s.count(a) == 1
    s = s.replace(a, a + NL + "  if(k8_cap>0&&num_cpus>k8_cap) num_cpus=k8_cap;  /* patch 8 */")
    a = "  FORTRAN(mafillsmforc,(nforc"; assert s.count(a) == 1
    s = s.replace(a, "  if(!k8_noforc) FORTRAN(mafillsmforc,(nforc")
    a = '#include "CalculiX.h"' + NL; assert s.count(a) == 1
    s = s.replace(a, a + "#include <string.h>" + NL, 1)
    w = K8_C.replace("@SIG@", sig).replace("@R0@", call({})).replace("@RI@", call({"ipkon": "ipk"})).replace("@RV@", call({"ad": "ad_v", "au": "au_v", "fext": "fext_v"}))
    return s + NL + w

def nonlingeo(s):  # patch 8: the Newton-loop call only
    w = s.index("while(icntrl==0){"); i = s.index("mafillsmmain(", w); j = s.index(");", i) + 2
    s = s[:i] + "{extern ITG k8_in;extern char *k8_lab;k8_in=1;k8_lab=labmpc;}  /* patch 8: mafillsmmain resets both */" + NL + chr(9) + s[i:]
    # patch 2, frictionless contact: the pardiso_main call of the Newton loop (the ithermal<2 branch) is the one that may keep its factorization
    a = "if(*ithermal<2){" + NL + chr(9) + "    pardiso_main(ad,au,adb,aub,&sigma,b,icol,irow,&neq[0],&nzs[0]," + NL + chr(9)*3 + " &symmetryflag,&inputformat,jq,&nzs[2],&nrhs);"
    k = s.index(a, s.index("while(icntrl==0){"))
    s = s[:k] + "pd_nlc=(ncont!=0&&*mortar!=1);  /* patch 2: frictionless contact may keep the factorization */" + NL + chr(9) + "  " + s[k:k + len(a)] + "pd_nlc=0;" + s[k + len(a):]
    h = '#include "CalculiX.h"' + NL; assert s.count(h) == 1
    return s.replace(h, h + "extern ITG pd_nlc;  /* patch 2 (pardiso.c) */" + NL)

patch("pardiso.c", pardiso)
patch("pardiso.c", pd5)
patch("mastruct.c", mastruct)
patch("linstatic.c", linstatic)
patch("mafillsmmain.c", mafill)
patch("mafillsmasmain.c", mafill)
patch("remastruct.c", remastruct)
patch("mafillsmmain.c", mafill8)
patch("nonlingeo.c", nonlingeo)
