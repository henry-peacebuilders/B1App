"use client";

import React, { forwardRef, useImperativeHandle, useEffect } from "react";
import { FormCardPayment } from "./FormCardPayment";
import { FormPayEnginePayment } from "./FormPayEnginePayment";
import { ApiHelper } from "@churchapps/apphelper";
import { QuestionInterface } from "@churchapps/helpers";
import { CircularProgress, Box } from "@mui/material";

interface Props {
    churchId: string;
    question: QuestionInterface;
}

export const DynamicPaymentForm = forwardRef((props: Props, ref) => {
    const [activeProvider, setActiveProvider] = React.useState<"stripe" | "kingdomfunding" | null>(null);
    const [isLoading, setIsLoading] = React.useState(true);
    const stripeFormRef = React.useRef(null);
    const payEngineFormRef = React.useRef(null);

    const loadGateways = async () => {
        try {
            const response: any = await ApiHelper.get(`/donate/gateways/${props.churchId}`, "GivingApi");
            const gateways = Array.isArray(response?.gateways) ? response.gateways : [];
            const enabledGateways = gateways.filter((g: any) => g && g.enabled !== false);

            const kingdomFunding = enabledGateways.find((g: any) => g.provider?.toLowerCase() === "kingdomfunding");
            const stripe = enabledGateways.find((g: any) => g.provider?.toLowerCase() === "stripe");

            if (kingdomFunding) {
                setActiveProvider("kingdomfunding");
            } else if (stripe) {
                setActiveProvider("stripe");
            }
        } catch (err) {
            console.error("Error loading gateways:", err);
            setActiveProvider("stripe"); // Fallback to Stripe
        } finally {
            setIsLoading(false);
        }
    };

    useImperativeHandle(ref, () => ({
        handlePayment: async () => {
            if (activeProvider === "kingdomfunding" && payEngineFormRef.current) {
                return await payEngineFormRef.current.handlePayment();
            } else if (activeProvider === "stripe" && stripeFormRef.current) {
                return await stripeFormRef.current.handlePayment();
            }
            return { paymentSuccessful: false, errors: ["Payment form not ready"] };
        },
        questionId: props.question.id
    }));

    useEffect(() => {
        loadGateways();
    }, [props.churchId]);

    if (isLoading) {
        return (
            <Box sx={{ display: "flex", justifyContent: "center", alignItems: "center", padding: 4 }}>
                <CircularProgress />
            </Box>
        );
    }

    if (activeProvider === "kingdomfunding") {
        return <FormPayEnginePayment ref={payEngineFormRef} churchId={props.churchId} question={props.question} />;
    }

    return <FormCardPayment ref={stripeFormRef} churchId={props.churchId} question={props.question} />;
});

DynamicPaymentForm.displayName = "DynamicPaymentForm";
